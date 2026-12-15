import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { discordApi, discordConfig, postWebhook } from "@/lib/discord/core"

/* Organizer's "Send a test message": proves the chosen channel (or pasted webhook) works, without notifying players. */
export async function POST(request: NextRequest) {
  const { tournamentId } = (await request.json().catch(() => ({}))) as { tournamentId?: string }
  if (!tournamentId) return NextResponse.json({ ok: false, reason: "tournamentId required" }, { status: 400 })
  const supabase = await createClient()
  const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: tournamentId })
  if (can !== true) return NextResponse.json({ ok: false, reason: "Organizers and TOs only." }, { status: 403 })
  const db = createAdminClient()
  const { data: t } = await db.from("tournaments").select("name").eq("id", tournamentId).maybeSingle()
  const { data: link } = await db.from("discord_tournament_links").select("guild_id, announce_channel_id, staff_channel_id, has_webhook").eq("tournament_id", tournamentId).maybeSingle()
  const content = `MAJH Events is connected: **${t?.name ?? "this tournament"}** will post here.`
  try {
    if (link?.guild_id && discordConfig().botToken && (link.announce_channel_id || link.staff_channel_id)) {
      await discordApi(`/channels/${link.announce_channel_id ?? link.staff_channel_id}/messages`, { method: "POST", body: { content, allowed_mentions: { parse: [] } } })
    } else if (link?.has_webhook) {
      const { data: url } = await db.rpc("discord_webhook_for", { p_tournament: tournamentId })
      await postWebhook(String(url), { content, allowed_mentions: { parse: [] } })
    } else {
      return NextResponse.json({ ok: false, reason: "Pick a channel (or paste a webhook) first." })
    }
  } catch (e) {
    return NextResponse.json({ ok: false, reason: e instanceof Error ? e.message.slice(0, 200) : "Failed" })
  }
  return NextResponse.json({ ok: true })
}
