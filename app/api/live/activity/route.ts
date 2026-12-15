import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { playerName } from "@/lib/tournament-public-data"

export const dynamic = "force-dynamic"

/*
  GET /api/live/activity: what is happening on MAJH besides live streams (those are /api/live). Feeds the live hub's
  Hot / Matches / Events / Streams tabs and the home page's LIVE NOW strip, so they show real activity even when
  nothing is on air. Public data only: names, scores, titles and counts; never e-mails, money or private rooms.

    hotMedia       the most-watched public videos of the last 30 days (by views, then likes)
    newMedia       the newest public videos, clips and replays
    replays        the newest stream replays and tournament broadcasts
    playing        open-queue and friends rooms playing right now, per game (counts only)
    recentResults  the latest confirmed tournament matches (names and scores)
    upcoming       tournaments open for registration or starting soon
    recentEvents   tournaments finished in the last 30 days (with their overview pages)
*/
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export async function GET() {
  const db = createAdminClient()
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()
  const mediaCols = "id, title, media_type, thumbnail_url, duration_seconds, view_count, like_count, comment_count, share_count, published_at, created_at, game:games(name)"
  const publicMedia = () => db.from("player_media").select(mediaCols).eq("visibility", "public").eq("moderation_status", "approved")

  const [hot, fresh, replays, queue, rooms, results, upcoming, finished] = await Promise.all([
    publicMedia().gte("created_at", since).order("view_count", { ascending: false }).order("like_count", { ascending: false }).limit(6),
    publicMedia().order("created_at", { ascending: false }).limit(8),
    publicMedia().in("media_type", ["vod", "full_match"]).order("created_at", { ascending: false }).limit(6),
    db.rpc("queue_counts"),
    db.from("match_rooms").select("kind, game:games(name, slug)").eq("status", "playing").in("kind", ["spar", "friend"]),
    db.from("tournament_matches")
      .select("id, player1_wins, player2_wins, draws, is_bye, updated_at, winner_id, player1_id, player2_id, p1:profiles!tournament_matches_player1_id_fkey(display_name, first_name, last_name, username), p2:profiles!tournament_matches_player2_id_fkey(display_name, first_name, last_name, username), tournament:tournaments(name, slug, status)")
      .eq("status", "confirmed").eq("is_bye", false).order("updated_at", { ascending: false }).limit(6),
    db.from("tournaments").select("id, name, slug, status, start_date, entry_fee_cents, game:games(name)")
      .in("status", ["registration", "in_progress"]).order("start_date", { ascending: true, nullsFirst: false }).limit(20),
    db.from("tournaments").select("id, name, slug, status, end_date, start_date, game:games(name)")
      .eq("status", "completed").gte("updated_at", since).order("updated_at", { ascending: false }).limit(6),
  ])

  const media = (rows: unknown) => ((rows as Record<string, unknown>[] | null) ?? []).map((m) => ({
    id: m.id as string, title: m.title as string, type: m.media_type as string, thumbnail: (m.thumbnail_url as string | null) ?? null,
    duration: (m.duration_seconds as number | null) ?? null, views: (m.view_count as number) ?? 0, likes: (m.like_count as number) ?? 0,
    comments: (m.comment_count as number) ?? 0, shares: (m.share_count as number) ?? 0,
    at: (m.published_at as string | null) ?? (m.created_at as string), game: one(m.game as { name: string } | null)?.name ?? null,
    href: `/media/${m.id}`,
  }))

  // rooms playing now, by game (queue_counts covers the queue; friends rooms are counted here)
  const playingByGame = new Map<string, { game: string; slug: string | null; spar: number; friend: number }>()
  for (const r of (rooms.data ?? []) as { kind: string; game: unknown }[]) {
    const g = one(r.game as { name: string; slug: string } | null)
    const key = g?.slug ?? "other"
    const cur = playingByGame.get(key) ?? { game: g?.name ?? "Other", slug: g?.slug ?? null, spar: 0, friend: 0 }
    if (r.kind === "friend") cur.friend += 1
    else cur.spar += 1
    playingByGame.set(key, cur)
  }
  const queueWaiting = ((queue.data as { slug: string; name: string; waiting: number; playing: number }[] | null) ?? [])
    .filter((g) => g.waiting > 0)
    .map((g) => ({ game: g.name, slug: g.slug, waiting: g.waiting }))

  return NextResponse.json({
    hotMedia: media(hot.data),
    newMedia: media(fresh.data),
    replays: media(replays.data),
    playing: [...playingByGame.values()],
    waiting: queueWaiting,
    recentResults: ((results.data ?? []) as Record<string, unknown>[]).map((m) => {
      const t = one(m.tournament as { name: string; slug: string; status: string } | null)
      return {
        id: m.id as string, at: m.updated_at as string,
        p1: playerName(one(m.p1 as never)), p2: playerName(one(m.p2 as never)),
        p1Wins: (m.player1_wins as number) ?? 0, p2Wins: (m.player2_wins as number) ?? 0, draws: (m.draws as number) ?? 0,
        tournament: t?.name ?? null, href: t ? `/esports/tournaments/${t.slug}/overview` : null,
      }
    }),
    // registration whose start has passed can't be joined any more (join_tournament, 161): leave those out
    upcoming: ((upcoming.data ?? []) as Record<string, unknown>[])
      .filter((t) => t.status === "in_progress" || !t.start_date || Date.parse(t.start_date as string) > Date.now())
      .slice(0, 6)
      .map((t) => ({
      id: t.id as string, name: t.name as string, status: t.status as string, start: (t.start_date as string | null) ?? null,
      paid: Number(t.entry_fee_cents ?? 0) > 0, game: one(t.game as { name: string } | null)?.name ?? null,
      href: `/esports/tournaments/${t.slug}`,
    })),
    recentEvents: ((finished.data ?? []) as Record<string, unknown>[]).map((t) => ({
      id: t.id as string, name: t.name as string, end: (t.end_date as string | null) ?? (t.start_date as string | null) ?? null,
      game: one(t.game as { name: string } | null)?.name ?? null, href: `/esports/tournaments/${t.slug}/overview`,
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30" } })
}
