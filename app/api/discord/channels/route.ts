import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { discordApi, discordConfig } from "@/lib/discord/core"

/* For the organizer's Discord card: is the MAJH app set up, which server is connected, and its text channels. */
export async function GET(request: NextRequest) {
  const t = request.nextUrl.searchParams.get("tournament")
  if (!t) return NextResponse.json({ error: "tournament required" }, { status: 400 })
  const supabase = await createClient()
  const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: t })
  if (can !== true) return NextResponse.json({ error: "Only this tournament's organizer or TOs can change its Discord." }, { status: 403 })
  const { ready, missing } = discordConfig()
  const { data: link } = await createAdminClient().from("discord_tournament_links").select("*").eq("tournament_id", t).maybeSingle()
  let channels: { id: string; name: string; type: number }[] = []
  let error: string | null = null
  if (ready && link?.guild_id) {
    try {
      const all = await discordApi<{ id: string; name: string; type: number; position: number }[]>(`/guilds/${link.guild_id}/channels`)
      channels = all.filter((c) => c.type === 0 || c.type === 5).sort((a, b) => a.position - b.position).map(({ id, name, type }) => ({ id, name, type }))
    } catch (e) {
      error = /Missing Access|50001|404/.test(String(e)) ? "The MAJH bot is no longer in that server. Add it again." : "Couldn't read the server's channels."
    }
  }
  return NextResponse.json({ ready, missing, link: link ?? null, channels, error })
}
