import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { discordApi, discordConfig, postWebhook, siteOrigin } from "@/lib/discord/core"
import { getPublicRounds, getPublicStandings, playerName } from "@/lib/tournament-public-data"

/*
  The send side of the bridge (migration 172). Rows in public.discord_outbox are written by triggers on MAJH
  (announcements, round starts, tickets, results); this turns each into a Discord post, thread or staff card.
  Ticket threads are private: the player and the tournament's staff, each only if they linked Discord.
*/

type Row = { id: number; tournament_id: string; kind: string; ref_id: string | null; payload: Record<string, unknown>; attempts: number }
type Link = {
  tournament_id: string; guild_id: string | null; announce_channel_id: string | null; staff_channel_id: string | null
  tickets_channel_id: string | null; has_webhook: boolean
}

const BUTTON = { primary: 1, secondary: 2, success: 3, danger: 4, link: 5 }
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

async function linkedIds(userIds: string[]) {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return new Map<string, string>()
  // linked on the profile, or signed in with Discord (migration 174)
  const { data } = await createAdminClient().rpc("discord_ids_for", { p_users: ids })
  return new Map(((data as { user_id: string; discord_user_id: string | null }[] | null) ?? []).filter((r) => r.discord_user_id).map((r) => [r.user_id, r.discord_user_id as string]))
}

async function names(userIds: string[]) {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return new Map<string, string>()
  const { data } = await createAdminClient().from("profiles").select("id, display_name, first_name, last_name, username").in("id", ids)
  return new Map((data ?? []).map((p) => [p.id as string, playerName(p)]))
}

/* A channel post: the bot when the server is connected, else the pasted webhook. */
async function post(link: Link, channelId: string | null, body: Record<string, unknown>) {
  if (link.guild_id && channelId && discordConfig().botToken) {
    return discordApi<{ id: string }>(`/channels/${channelId}/messages`, { method: "POST", body: { allowed_mentions: { parse: [] }, ...body } })
  }
  if (link.has_webhook) {
    const { data: url } = await createAdminClient().rpc("discord_webhook_for", { p_tournament: link.tournament_id })
    if (url) { await postWebhook(String(url), { allowed_mentions: { parse: [] }, ...body }); return { id: "" } }
  }
  return null
}

async function tournamentOf(id: string) {
  const { data } = await createAdminClient().from("tournaments").select("id, name, slug, created_by").eq("id", id).maybeSingle()
  return data
}

async function staffIds(tournamentId: string, createdBy: string | null) {
  const { data } = await createAdminClient().from("tournament_staff").select("user_id").eq("tournament_id", tournamentId)
  return [...new Set([createdBy, ...(data ?? []).map((s) => s.user_id as string)].filter(Boolean) as string[])]
}

function ticketCard(issue: { id: string; title: string; status: string; category: string; description: string | null },
  reporter: string, claimedBy: string | null, origin: string, threadId?: string | null, guildId?: string | null) {
  const lines = [
    `**Ticket: ${clip(issue.title, 180)}**`,
    `From ${reporter} · ${issue.category.replace(/_/g, " ")} · **${issue.status.replace("_", " ")}**`,
    claimedBy ? `Claimed by **${claimedBy}**` : "Unclaimed: press Claim to take it",
    issue.description ? `> ${clip(issue.description.replace(/\n/g, " "), 300)}` : "",
  ].filter(Boolean)
  const closed = ["resolved", "closed"].includes(issue.status)
  const row: Record<string, unknown>[] = []
  if (!closed) {
    row.push({ type: 2, style: BUTTON.primary, label: claimedBy ? "Take over" : "Claim", custom_id: `claim:${issue.id}` })
    row.push({ type: 2, style: BUTTON.secondary, label: "Reply", custom_id: `reply:${issue.id}` })
    row.push({ type: 2, style: BUTTON.success, label: "Resolve", custom_id: `resolve:${issue.id}` })
  }
  if (threadId && guildId) row.push({ type: 2, style: BUTTON.link, label: "Open thread", url: `https://discord.com/channels/${guildId}/${threadId}` })
  row.push({ type: 2, style: BUTTON.link, label: "Open on MAJH", url: `${origin}/dashboard/staff` })
  return { content: lines.join("\n"), components: [{ type: 1, components: row.slice(0, 5) }] }
}

async function sendOne(row: Row, link: Link, origin: string): Promise<"sent" | "skipped"> {
  const db = createAdminClient()
  const t = await tournamentOf(row.tournament_id)
  if (!t) return "skipped"
  const eventUrl = `${origin}/esports/tournaments/${t.slug}`

  if (row.kind === "announcement") {
    const { data: a } = await db.from("tournament_announcements").select("message, priority").eq("id", row.ref_id).maybeSingle()
    if (!a) return "skipped"
    const r = await post(link, link.announce_channel_id, {
      content: `**${t.name}**${a.priority === "urgent" || a.priority === "high" ? " (important)" : ""}\n${clip(a.message, 1800)}`,
      components: [{ type: 1, components: [{ type: 2, style: BUTTON.link, label: "Open on MAJH", url: eventUrl }] }],
    })
    return r ? "sent" : "skipped"
  }

  if (row.kind === "round_started") {
    const rounds = await getPublicRounds(row.tournament_id)
    const r = rounds.find((x) => x.id === row.ref_id)
    if (!r) return "skipped"
    const ids = r.matches.flatMap((m) => [m.p1?.id, m.p2?.id]).filter(Boolean) as string[]
    const disc = await linkedIds(ids)
    const who = (p: { id: string; name: string } | null) => (p ? (disc.get(p.id) ? `<@${disc.get(p.id)}>` : p.name) : "TBD")
    const label = r.type === "swiss" ? `Round ${r.number}` : r.type === "finals" ? "The final" : "Top cut"
    const lines = r.matches.slice(0, 40).map((m) => m.isBye ? `${who(m.p1)}: bye` : `${m.table != null ? `Table ${m.table}: ` : ""}${who(m.p1)} vs ${who(m.p2)}`)
    if (r.matches.length > 40) lines.push(`…and ${r.matches.length - 40} more on MAJH`)
    const res = await post(link, link.announce_channel_id, {
      content: clip(`**${t.name}: ${label} is live.** Your match room is open on MAJH.\n${lines.join("\n")}`, 1990),
      allowed_mentions: { users: [...disc.values()].slice(0, 100) },
      components: [{ type: 1, components: [
        { type: 2, style: BUTTON.link, label: "Open my match", url: `${origin}/dashboard/player-portal/${t.id}` },
        { type: 2, style: BUTTON.link, label: "Pairings and standings", url: `${eventUrl}/overview` },
      ] }],
    })
    return res ? "sent" : "skipped"
  }

  if (row.kind === "event_finished") {
    const st = await getPublicStandings(row.tournament_id, 8)
    const lines = st.map((s) => `${s.rank}. ${s.player.name} (${s.matchWins}-${s.matchLosses}${s.matchDraws ? `-${s.matchDraws}` : ""})`)
    const res = await post(link, link.announce_channel_id, {
      content: clip(`**${t.name} is complete.**${st[0] ? ` Congratulations ${st[0].player.name}!` : ""}\n${lines.join("\n")}`, 1990),
      components: [{ type: 1, components: [{ type: 2, style: BUTTON.link, label: "Final standings and replays", url: `${eventUrl}/overview` }] }],
    })
    return res ? "sent" : "skipped"
  }

  // tickets need the MAJH app in the server
  if (!link.guild_id || !discordConfig().botToken) return "skipped"
  const issueId = row.ref_id && row.kind !== "ticket_message" ? row.ref_id : null

  if (row.kind === "ticket_opened" && issueId) {
    const { data: i } = await db.from("tournament_issues").select("id, title, status, category, description, reported_by, assigned_to").eq("id", issueId).maybeSingle()
    if (!i) return "skipped"
    const { data: existing } = await db.from("discord_ticket_threads").select("thread_id").eq("issue_id", i.id).maybeSingle()
    if (existing) return "sent"
    const parent = link.tickets_channel_id || link.staff_channel_id || link.announce_channel_id
    if (!parent) return "skipped"
    const staff = await staffIds(t.id, t.created_by)
    const nm = await names([i.reported_by, i.assigned_to].filter(Boolean) as string[])
    const disc = await linkedIds([i.reported_by, ...staff].filter(Boolean) as string[])
    const thread = await discordApi<{ id: string }>(`/channels/${parent}/threads`, {
      method: "POST", body: { name: clip(`Ticket: ${i.title}`, 95), type: 12, invitable: false, auto_archive_duration: 1440 },
    })
    for (const uid of [i.reported_by, ...staff]) {
      const d = uid ? disc.get(uid) : null
      if (d) await discordApi(`/channels/${thread.id}/thread-members/${d}`, { method: "PUT" }).catch(() => {})
    }
    const reporter = nm.get(i.reported_by) ?? "a player"
    await discordApi(`/channels/${thread.id}/messages`, { method: "POST", body: {
      content: clip(`**${i.title}**\nFrom ${reporter}${disc.get(i.reported_by) ? ` (<@${disc.get(i.reported_by)}>)` : ""}.\n${i.description ? `> ${i.description}\n` : ""}\nType here: everything in this thread is saved to the ticket on MAJH, and replies from MAJH appear here.`, 1990),
      allowed_mentions: { users: disc.get(i.reported_by) ? [disc.get(i.reported_by)] : [] },
    } })
    let staffMessageId: string | null = null
    if (link.staff_channel_id) {
      const card = ticketCard(i, reporter, i.assigned_to ? nm.get(i.assigned_to) ?? "staff" : null, origin, thread.id, link.guild_id)
      const m = await discordApi<{ id: string }>(`/channels/${link.staff_channel_id}/messages`, { method: "POST", body: { ...card, allowed_mentions: { parse: [] } } })
      staffMessageId = m.id
    }
    await db.from("discord_ticket_threads").insert({ issue_id: i.id, guild_id: link.guild_id, thread_id: thread.id, staff_message_id: staffMessageId })
    return "sent"
  }

  if (row.kind === "ticket_message") {
    const { data: m } = await db.from("tournament_issue_messages").select("id, issue_id, author_id, body, internal, source").eq("id", Number(row.ref_id)).maybeSingle()
    if (!m || m.internal || m.source === "discord") return "skipped"
    const { data: th } = await db.from("discord_ticket_threads").select("thread_id").eq("issue_id", m.issue_id).maybeSingle()
    if (!th) throw new Error("ticket thread not made yet; retrying")   // requeued: the opener runs first
    const nm = await names([m.author_id])
    await discordApi(`/channels/${th.thread_id}/messages`, { method: "POST", body: {
      content: clip(`**${nm.get(m.author_id) ?? "Staff"}** (on MAJH): ${m.body}`, 1990), allowed_mentions: { parse: [] },
    } })
    return "sent"
  }

  if (row.kind === "ticket_status" && issueId) {
    const { data: i } = await db.from("tournament_issues").select("id, title, status, category, description, reported_by, assigned_to").eq("id", issueId).maybeSingle()
    const { data: th } = await db.from("discord_ticket_threads").select("thread_id, staff_message_id").eq("issue_id", issueId).maybeSingle()
    if (!i || !th) return "skipped"
    const nm = await names([i.reported_by, i.assigned_to].filter(Boolean) as string[])
    const claimed = i.assigned_to ? nm.get(i.assigned_to) ?? "staff" : null
    if (link.staff_channel_id) {
      // keep the staff card in step with MAJH; if it was deleted (or never posted), post a fresh one and remember it.
      // Any other failure is thrown so the row retries and the reason shows in discord_outbox.last_error.
      const card = ticketCard(i, nm.get(i.reported_by) ?? "a player", claimed, origin, th.thread_id, link.guild_id)
      let edited = false
      if (th.staff_message_id) {
        try {
          await discordApi(`/channels/${link.staff_channel_id}/messages/${th.staff_message_id}`, { method: "PATCH", body: { ...card, allowed_mentions: { parse: [] } } })
          edited = true
        } catch (e) {
          if (!/Discord 404/.test(String(e))) throw e
        }
      }
      if (!edited) {
        const m = await discordApi<{ id: string }>(`/channels/${link.staff_channel_id}/messages`, { method: "POST", body: { ...card, allowed_mentions: { parse: [] } } })
        await db.from("discord_ticket_threads").update({ staff_message_id: m.id }).eq("issue_id", issueId)
      }
    }
    const note = ["resolved", "closed"].includes(i.status) ? `Ticket ${i.status}.` : claimed ? `${claimed} has this ticket.` : `Ticket is ${i.status.replace("_", " ")}.`
    await discordApi(`/channels/${th.thread_id}/messages`, { method: "POST", body: { content: note, allowed_mentions: { parse: [] } } })
    if (["resolved", "closed"].includes(i.status)) {
      await discordApi(`/channels/${th.thread_id}`, { method: "PATCH", body: { archived: true } }).catch(() => {})
    }
    return "sent"
  }
  return "skipped"
}

/* Send what's queued. Safe to run from several places at once (rows are taken with skip-locked). */
export async function drainDiscordOutbox(origin?: string, limit = 25): Promise<{ sent: number; failed: number; skipped: number }> {
  const db = createAdminClient()
  const { data: rows } = await db.rpc("discord_outbox_take", { p_limit: limit })
  const out = { sent: 0, failed: 0, skipped: 0 }
  if (!rows?.length) return out
  const tids = [...new Set((rows as Row[]).map((r) => r.tournament_id))]
  const { data: links } = await db.from("discord_tournament_links").select("tournament_id, guild_id, announce_channel_id, staff_channel_id, tickets_channel_id, has_webhook").in("tournament_id", tids)
  const byT = new Map((links ?? []).map((l) => [l.tournament_id as string, l as Link]))
  const site = siteOrigin(origin)
  // tickets in order: an opener before its messages
  const ordered = (rows as Row[]).sort((a, b) => a.id - b.id)
  for (const row of ordered) {
    const link = byT.get(row.tournament_id)
    try {
      const r = link ? await sendOne(row, link, site) : "skipped"
      await db.from("discord_outbox").update({ status: r, sent_at: new Date().toISOString(), last_error: null }).eq("id", row.id)
      out[r === "sent" ? "sent" : "skipped"]++
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await db.from("discord_outbox").update({ status: row.attempts >= 5 ? "failed" : "queued", last_error: msg.slice(0, 500) }).eq("id", row.id)
      out.failed++
    }
  }
  return out
}
