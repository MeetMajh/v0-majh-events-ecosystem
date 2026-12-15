import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { siteOrigin, verifyDiscordRequest } from "@/lib/discord/core"
import { getPublicStandings } from "@/lib/tournament-public-data"

export const dynamic = "force-dynamic"

/*
  Discord sends every button press, slash command and form here (signed; anything unsigned is refused).
  Each action runs as the person's linked MAJH account through the same database functions as the website
  (public.discord_act, migration 172), so Discord can't do anything that person couldn't do on majhevents.com.
*/

const EPHEMERAL = 64
const say = (content: string, ephemeral = true) =>
  NextResponse.json({ type: 4, data: { content, flags: ephemeral ? EPHEMERAL : 0, allowed_mentions: { parse: [] } } })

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

export async function POST(request: NextRequest) {
  const raw = await request.text()
  if (!verifyDiscordRequest(raw, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"))) {
    return new NextResponse("invalid request signature", { status: 401 })
  }
  const i = JSON.parse(raw)
  if (i.type === 1) return NextResponse.json({ type: 1 })   // Discord checking the endpoint

  const origin = siteOrigin(new URL(request.url).origin)
  const linkUrl = `${origin}/dashboard/profile#discord`
  const userId: string | undefined = i.member?.user?.id ?? i.user?.id
  if (!userId) return say("Couldn't tell who you are.")
  const db = createAdminClient()
  const act = async (action: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc("discord_act", { p_discord_user: userId, p_action: action, p_args: args })
    if (error) return { ok: false, reason: error.message }
    return data as { ok: boolean; reason?: string; [k: string]: unknown }
  }
  const notLinked = () => say(`First connect your Discord to your MAJH account (one time): ${linkUrl}`)
  const fail = (r: { reason?: string; claimed_by_name?: unknown }) =>
    r.reason === "not_linked" ? notLinked()
    : r.reason === "claimed" ? say(`${String(r.claimed_by_name ?? "Another staff member")} already has this ticket.`)
    : say(REASONS[r.reason ?? ""] ?? `Not done: ${r.reason ?? "unknown error"}`)

  // slash commands
  if (i.type === 2) {
    const name: string = i.data?.name
    const opt = (n: string) => (i.data?.options ?? []).find((o: { name: string }) => o.name === n)?.value as string | undefined
    if (name === "majh-link") return say(`Connect your Discord to MAJH: ${linkUrl}`)
    const t = await tournamentForGuild(i.guild_id)
    if (!t) return say("This server isn't connected to a MAJH tournament yet. The organizer connects it from the tournament controller on majhevents.com.")
    if (name === "standings") {
      const st = await getPublicStandings(t.id, 8)
      const lines = st.map((s) => `${s.rank}. ${s.player.name} (${s.matchWins}-${s.matchLosses}${s.matchDraws ? `-${s.matchDraws}` : ""}, ${s.points} pts)`)
      return say(`**${t.name}**\n${lines.join("\n") || "No standings yet."}\n${origin}/esports/tournaments/${t.slug}/overview`)
    }
    const r = name === "announce" ? await act("announce", { tournament_id: t.id, message: opt("message") })
      : name === "ticket" ? await act("open_ticket", { tournament_id: t.id, category: "other", title: (opt("message") ?? "").slice(0, 80), body: opt("message") })
      : name === "checkin" ? await act("check_in", { tournament_id: t.id })
      : { ok: false, reason: "unknown command" }
    if (!r.ok) return fail(r)
    return say(name === "announce" ? "Announced on MAJH and here." : name === "ticket" ? "Ticket opened. Staff will answer in a private thread here and on MAJH." : r.already ? "You're already checked in." : `Checked in to ${t.name}.`)
  }

  // buttons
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
    if (kind === "claim") {
      const r = await act("ticket_claim", { issue_id: id })
      return r.ok ? say("It's yours. Everyone else now sees you have it.") : fail(r)
    }
    if (kind === "checkin") {
      const r = await act("check_in", { tournament_id: id })
      return r.ok ? say("You're checked in.") : fail(r)
    }
    return say("That button has expired.")
  }

  // forms
  if (i.type === 5) {
    const [kind, id] = String(i.data?.custom_id ?? "").split(":")
    const field = (n: string) => (i.data?.components ?? []).flatMap((row: { components: { custom_id: string; value: string }[] }) => row.components).find((c: { custom_id: string }) => c.custom_id === n)?.value
    const r = kind === "replym" ? await act("ticket_reply", { issue_id: id, body: field("body") })
      : kind === "resolvem" ? await act("ticket_resolve", { issue_id: id, resolution: field("resolution") })
      : { ok: false, reason: "unknown form" }
    return r.ok ? say(kind === "replym" ? "Saved to the ticket on MAJH." : "Resolved on MAJH.") : fail(r)
  }
  return say("Not supported.")
}
