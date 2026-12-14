import "server-only"
import { createAdminClient } from "@/lib/supabase/server"

/*
  Public tournament data for overlays, the broadcast and the shareable overview. Only what any spectator may see:
  names, avatars, records, pairings and results. Never e-mails, money or internal notes.
  Standings come from tournament_player_stats (derived by the referee, migration 142); rounds and matches from
  tournament_rounds / tournament_matches (swiss, elimination, finals).
*/

export type PublicPlayer = { id: string; name: string; avatar: string | null }
export type PublicStanding = {
  rank: number; player: PublicPlayer; points: number; matchWins: number; matchLosses: number; matchDraws: number
  gameWins: number; gameLosses: number; omw: number; dropped: boolean
}
export type PublicMatch = {
  id: string; table: number | null; p1: PublicPlayer | null; p2: PublicPlayer | null
  p1Wins: number; p2Wins: number; draws: number; winnerId: string | null; isBye: boolean; status: string; done: boolean
}
export type PublicRound = { id: string; number: number; type: string; status: string; matches: PublicMatch[] }
export type PublicTournament = {
  id: string; name: string; slug: string; status: string; format: string; startDate: string | null
  game: string | null; topCut: number | null; players: number
}

const DONE = new Set(["confirmed", "completed"])

export function playerName(p: { display_name?: string | null; first_name?: string | null; last_name?: string | null; username?: string | null } | null | undefined) {
  if (!p) return "Player"
  return p.display_name?.trim() || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.username?.trim() || "Player"
}

export async function getPublicTournament(idOrSlug: string): Promise<PublicTournament | null> {
  const db = createAdminClient()
  const isId = /^[0-9a-f-]{36}$/i.test(idOrSlug)
  const { data: t } = await db.from("tournaments")
    .select("id, name, slug, status, format, start_date, top_cut_size, game:games(name)")
    .eq(isId ? "id" : "slug", idOrSlug).maybeSingle()
  if (!t) return null
  const { count } = await db.from("tournament_participants").select("id", { count: "exact", head: true }).eq("tournament_id", t.id)
  const game = Array.isArray(t.game) ? t.game[0] : t.game
  return {
    id: t.id, name: t.name, slug: t.slug, status: t.status, format: t.format, startDate: t.start_date,
    game: (game as { name?: string } | null)?.name ?? null, topCut: t.top_cut_size, players: count ?? 0,
  }
}

async function profiles(ids: string[]): Promise<Map<string, PublicPlayer>> {
  const out = new Map<string, PublicPlayer>()
  const uniq = [...new Set(ids.filter(Boolean))]
  if (!uniq.length) return out
  const { data } = await createAdminClient().from("profiles")
    .select("id, display_name, first_name, last_name, username, avatar_url").in("id", uniq)
  for (const p of data ?? []) out.set(p.id, { id: p.id, name: playerName(p), avatar: p.avatar_url })
  return out
}

/* Standings after Swiss (the swiss phase's derived stats). */
export async function getPublicStandings(tournamentId: string, limit = 64): Promise<PublicStanding[]> {
  const db = createAdminClient()
  const { data: phase } = await db.from("tournament_phases").select("id").eq("tournament_id", tournamentId)
    .eq("phase_type", "swiss").order("phase_order", { ascending: true }).limit(1).maybeSingle()
  let q = db.from("tournament_player_stats")
    .select("player_id, standing, points, match_wins, match_losses, match_draws, game_wins, game_losses, omw_percent, is_dropped")
    .eq("tournament_id", tournamentId).order("standing", { ascending: true, nullsFirst: false }).limit(limit)
  if (phase) q = q.eq("phase_id", phase.id)
  const { data } = await q
  const people = await profiles((data ?? []).map((r) => r.player_id))
  return (data ?? []).map((r, i) => ({
    rank: r.standing ?? i + 1,
    player: people.get(r.player_id) ?? { id: r.player_id, name: "Player", avatar: null },
    points: r.points ?? 0, matchWins: r.match_wins ?? 0, matchLosses: r.match_losses ?? 0, matchDraws: r.match_draws ?? 0,
    gameWins: r.game_wins ?? 0, gameLosses: r.game_losses ?? 0, omw: Number(r.omw_percent ?? 0), dropped: !!r.is_dropped,
  }))
}

/* Every round with its matches, in order (Swiss rounds, then the top cut). */
export async function getPublicRounds(tournamentId: string): Promise<PublicRound[]> {
  const db = createAdminClient()
  const { data: rounds } = await db.from("tournament_rounds").select("id, round_number, round_type, status, created_at")
    .eq("tournament_id", tournamentId).order("created_at", { ascending: true })
  if (!rounds?.length) return []
  const { data: matches } = await db.from("tournament_matches")
    .select("id, round_id, table_number, player1_id, player2_id, player1_wins, player2_wins, draws, winner_id, is_bye, status, bracket_position")
    .in("round_id", rounds.map((r) => r.id))
    .order("bracket_position", { ascending: true, nullsFirst: false }).order("table_number", { ascending: true, nullsFirst: false })
  const people = await profiles((matches ?? []).flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean) as string[])
  const pick = (id: string | null) => (id ? people.get(id) ?? { id, name: "Player", avatar: null } : null)
  return rounds.map((r) => ({
    id: r.id, number: r.round_number, type: r.round_type ?? "swiss", status: r.status,
    matches: (matches ?? []).filter((m) => m.round_id === r.id).map((m) => ({
      id: m.id, table: m.table_number, p1: pick(m.player1_id), p2: pick(m.player2_id),
      p1Wins: m.player1_wins ?? 0, p2Wins: m.player2_wins ?? 0, draws: m.draws ?? 0, winnerId: m.winner_id,
      isBye: !!m.is_bye, status: m.status, done: DONE.has(m.status) || !!m.is_bye,
    })),
  }))
}
