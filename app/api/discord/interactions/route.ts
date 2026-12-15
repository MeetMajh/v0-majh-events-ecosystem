import { after, NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { DISCORD_API, discordConfig, siteOrigin, verifyDiscordRequest } from "@/lib/discord/core"
import { getPublicStandings } from "@/lib/tournament-public-data"
import { drainDiscordOutbox } from "@/lib/discord/outbox"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/*
  Discord sends every slash command, button press and form here (signed; anything unsigned is refused).
  Discord waits only 3 seconds, so every answer is acknowledged at once ("MAJH is thinking…") and the work finishes
  in the background, then edits that message. Each action runs as the person's MAJH account (linked on the profile,
  or signed in with Discord) through the same database functions as the website (public.discord_act, 172/174).
  Commands: /spar /queue (open queue, 138) and /announce /ticket /checkin /standings /majh-link (tournaments, 172).
*/

const EPHEMERAL = 64
type Reply = { content: string; components?: unknown[]; public?: boolean }

const REASONS: Record<string, string> = {
  not_allowed: "You can't do that for this tournament.",
  claimed: "Someone else already has this ticket.",
  not_registered: "You're not registered for this tournament.",
  not_required: "This tournament doesn't use check-in.",
  not_open: "Check-in hasn't opened yet.",
  closed: "Check-in has closed.",
  empty: "That was empty, so nothing was sent.",
  not_found: "That ticket no longer exists.",
}

function playUrl(origin: string, slug: string, guild?: string) {
  const u = new URL(slug ? `/play/${slug}` : "/play", origin)
  u.searchParams.set("utm_source", "discord")
  u.searchParams.set("utm_medium", "bot")
  if (guild) u.searchParams.set("utm_campaign", `guild_${guild}`)
  return u.toString()
}

async function tournamentForGuild(guildId: string | undefined) {
  if (!guildId) return null
  const db = createAdminClient()
  const { data: links } = await db.from("discord_tournament_links").select("tournament_id").eq("guild_id", guildId)
  const ids = (links ?? []).map((l) => l.tournament_id as string)
  if (!ids.length) return null
  const { data: ts } = await db.from("tournaments").select("id, name, slug, status, start_date").in("id", ids)
  const rank = (s: string) => (s === "in_progress" ? 0 : s === "registration" ? 1 : 2)
  return (ts ?? []).sort((a, b) => rank(a.status) - rank(b.status) || String(b.start_date).localeCompare(String(a.start_date)))[0] ?? null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handle(i: any, origin: string): Promise<Reply> {
  const linkUrl = `${origin}/dashboard/profile#discord`
  const userId: string | undefined = i.member?.user?.id ?? i.user?.id
  if (!userId) return { content: "Couldn't tell who you are." }
  const db = createAdminClient()
  const act = async (action: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc("discord_act", { p_discord_user: userId, p_action: action, p_args: args })
    if (error) return { ok: false, reason: error.message } as { ok: boolean; reason?: string; [k: string]: unknown }
    return data as { ok: boolean; reason?: string; [k: string]: unknown }
  }
  const fail = (r: { reason?: string; claimed_by_name?: unknown }): Reply =>
    r.reason === "not_linked" ? { content: `First connect your Discord to your MAJH account (one time): ${linkUrl}` }
    : r.reason === "claimed" ? { content: `${String(r.claimed_by_name ?? "Another staff member")} already has this ticket.` }
    : { content: REASONS[r.reason ?? ""] ?? `Not done: ${r.reason ?? "unknown error"}` }

  if (i.type === 2) {
    const name: string = i.data?.name
    const opt = (n: string) => (i.data?.options ?? []).find((o: { name: string }) => o.name === n)?.value as string | undefined

    if (name === "spar" || name === "queue") {
      const { data } = await db.rpc("queue_counts")
      const games = (data as { slug: string; name: string; waiting: number; playing: number }[] | null) ?? []
      if (name === "queue") {
        const lines = games.map((g) => `**${g.name}**: ${g.waiting} waiting, ${g.playing} playing`)
        return { public: true, content: `MAJH open queue right now:\n${lines.join("\n") || "No games yet."}`,
          components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open the queue", url: playUrl(origin, "", i.guild_id) }] }] }
      }
      const game = games.find((g) => g.slug === opt("game"))
      if (!game) return { content: "That game isn't in the queue yet." }
      const waiting = game.waiting === 1 ? "1 player is waiting" : `${game.waiting} players are waiting`
      return { content: `**${game.name}** casual spar: unranked, no prizes. ${waiting}, ${game.playing} playing now.\nJoin the queue, ready up, and you'll get your opponent's ID to play.`,
        components: [{ type: 1, components: [{ type: 2, style: 5, label: `Queue for ${game.name}`, url: playUrl(origin, game.slug, i.guild_id) }] }] }
    }
    if (name === "majh-link") return { content: `Connect your Discord to MAJH: ${linkUrl}` }

    const t = await tournamentForGuild(i.guild_id)
    if (!t) return { content: "This server isn't connected to a MAJH tournament yet. The organizer connects it from the tournament controller on majhevents.com." }
    if (name === "standings") {
      const st = await getPublicStandings(t.id, 8)
      const lines = st.map((s) => `${s.rank}. ${s.player.name} (${s.matchWins}-${s.matchLosses}${s.matchDraws ? `-${s.matchDraws}` : ""}, ${s.points} pts)`)
      return { content: `**${t.name}**\n${lines.join("\n") || "No standings yet."}\n${origin}/esports/tournaments/${t.slug}/overview` }
    }
    const r = name === "announce" ? await act("announce", { tournament_id: t.id, message: opt("message") })
      : name === "ticket" ? await act("open_ticket", { tournament_id: t.id, category: "other", title: (opt("message") ?? "").slice(0, 80), body: opt("message") })
      : name === "checkin" ? await act("check_in", { tournament_id: t.id })
      : { ok: false, reason: "unknown command" }
    if (!r.ok) return fail(r)
    return { content: name === "announce" ? "Announced on MAJH and here." : name === "ticket" ? "Ticket opened. Staff will answer in a private thread here and on MAJH." : r.already ? "You're already checked in." : `Checked in to ${t.name}.` }
  }

  if (i.type === 3) {
    const [kind, id] = String(i.data?.custom_id ?? "").split(":")
    if (kind === "claim") { const r = await act("ticket_claim", { issue_id: id }); return r.ok ? { content: "It's yours. Everyone else now sees you have it." } : fail(r) }
    if (kind === "checkin") { const r = await act("check_in", { tournament_id: id }); return r.ok ? { content: "You're checked in." } : fail(r) }
    return { content: "That button has expired." }
  }

  if (i.type === 5) {
    const [kind, id] = String(i.data?.custom_id ?? "").split(":")
    const field = (n: string) => (i.data?.components ?? []).flatMap((row: { components: { custom_id: string; value: string }[] }) => row.components).find((c: { custom_id: string }) => c.custom_id === n)?.value
    const r = kind === "replym" ? await act("ticket_reply", { issue_id: id, body: field("body") })
      : kind === "resolvem" ? await act("ticket_resolve", { issue_id: id, resolution: field("resolution") })
      : { ok: false, reason: "unknown form" }
    return r.ok ? { content: kind === "replym" ? "Saved to the ticket on MAJH." : "Resolved on MAJH." } : fail(r)
  }
  return { content: "Not supported." }
}

/* Public answers that the whole channel should see (e.g. /queue); everything else only the person sees. */
function isPublic(i: { type: number; data?: { name?: string; options?: { name: string; value: unknown }[] } }) {
  if (i.type !== 2) return false
  if (i.data?.name === "queue") return true
  // /standings share:true posts for the whole channel; otherwise only the person who asked sees it
  return i.data?.name === "standings" && i.data.options?.some((o) => o.name === "share" && o.value === true) === true
}

/*
  Health check for setting the Interactions Endpoint URL. Shows which application and public key this site uses
  (both are public on Discord's portal; the bot token and client secret are never shown), so a mismatch is visible.
*/
export async function GET() {
  const { appId, publicKey, missing } = discordConfig()
  const keyOk = !!publicKey && /^[0-9a-f]{64}$/.test(publicKey)
  return NextResponse.json({
    endpoint: "MAJH Discord interactions",
    application_id: appId ?? null,
    public_key: publicKey ?? null,
    public_key_valid: keyOk,
    problem: !publicKey ? "DISCORD_PUBLIC_KEY is not set on this deployment."
      : !keyOk ? "DISCORD_PUBLIC_KEY is not a 64-character public key. Copy PUBLIC KEY from the app's General Information page (not the bot token or client secret)."
      : null,
    missing,
  })
}

export async function POST(request: NextRequest) {
  const raw = await request.text()
  if (!verifyDiscordRequest(raw, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"))) {
    return new NextResponse("invalid request signature", { status: 401 })
  }
  const i = JSON.parse(raw)
  if (i.type === 1) return NextResponse.json({ type: 1 })   // Discord checking the endpoint

  // forms open at once (no work to do)
  if (i.type === 3) {
    const [kind, id] = String(i.data?.custom_id ?? "").split(":")
    if (kind === "reply") {
      return NextResponse.json({ type: 9, data: { custom_id: `replym:${id}`, title: "Reply to the ticket", components: [{ type: 1, components: [
        { type: 4, custom_id: "body", label: "Your reply (saved on MAJH)", style: 2, max_length: 1800, required: true },
      ] }] } })
    }
    if (kind === "resolve") {
      return NextResponse.json({ type: 9, data: { custom_id: `resolvem:${id}`, title: "Resolve the ticket", components: [{ type: 1, components: [
        { type: 4, custom_id: "resolution", label: "Resolution (shown to the player)", style: 2, max_length: 1000, required: true },
      ] }] } })
    }
  }

  // everything else: acknowledge now, finish in the background, then edit the answer in place
  const origin = siteOrigin(new URL(request.url).origin)
  const appId = discordConfig().appId ?? i.application_id
  after(async () => {
    let reply: Reply
    try { reply = await handle(i, origin) } catch (e) {
      console.error("[discord] interaction", e)
      reply = { content: "Something went wrong on MAJH. Try again in a moment." }
    }
    await fetch(`${DISCORD_API}/webhooks/${appId}/${i.token}/messages/@original`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: reply.content, components: reply.components ?? [], allowed_mentions: { parse: [] } }),
    }).catch((e) => console.error("[discord] edit reply", e))
    // send what this action queued (a new ticket's thread, a claim) now instead of waiting for the worker's next pass
    await drainDiscordOutbox(origin, 10).catch((e) => console.error("[discord] drain after interaction", e))
  })
  return NextResponse.json({ type: 5, data: { flags: isPublic(i) ? 0 : EPHEMERAL } })
}
