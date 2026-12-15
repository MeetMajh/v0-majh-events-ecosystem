import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { DISCORD_API, discordConfig, oauthRedirectUri, readState, registerCommands } from "@/lib/discord/core"

/* Discord sends people back here after sign-in: link their account, or record the server the bot was added to. */
export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const state = readState(url.searchParams.get("state"))
  const code = url.searchParams.get("code")
  const fallback = state?.mode === "install" && state.t ? `/dashboard/tournaments/${state.t}` : state?.back ?? "/dashboard/profile"
  const back = (q: string) => NextResponse.redirect(new URL(`${fallback}${fallback.includes("?") ? "&" : "?"}discord=${q}${state?.mode === "link" ? "#discord" : ""}`, url.origin))
  if (!state) return back("expired")
  if (url.searchParams.get("error")) return back("cancelled")
  if (!code) return back("cancelled")

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== state.uid) return back("signed_out")

  const { appId, clientSecret } = discordConfig()
  const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: appId!, client_secret: clientSecret!, grant_type: "authorization_code", code, redirect_uri: oauthRedirectUri(url.origin) }),
  })
  if (!tokenRes.ok) return back("failed")
  const tok = (await tokenRes.json()) as { access_token: string; guild?: { id: string; name: string } }
  const meRes = await fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${tok.access_token}` } })
  if (!meRes.ok) return back("failed")
  const me = (await meRes.json()) as { id: string; username: string; global_name?: string | null }
  const db = createAdminClient()

  // whoever signs in with Discord here is linked, in both modes (an organizer who adds the bot is linked too)
  const { data: other } = await db.from("discord_accounts").select("user_id").eq("discord_user_id", me.id).maybeSingle()
  if (other && other.user_id !== user.id) return back("discord_used_elsewhere")
  await db.from("discord_accounts").upsert({ user_id: user.id, discord_user_id: me.id, discord_username: me.global_name || me.username, linked_at: new Date().toISOString() }, { onConflict: "user_id" })

  if (state.mode === "install") {
    if (!state.t || !tok.guild) return back("no_server")
    const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: state.t })
    if (can !== true) return back("not_allowed")
    await supabase.rpc("discord_link_set", { p_tournament: state.t, p_patch: {} })   // creates the row as the organizer
    await db.from("discord_tournament_links").update({ guild_id: tok.guild.id, guild_name: tok.guild.name, updated_at: new Date().toISOString() }).eq("tournament_id", state.t)
    await registerCommands().catch((e) => console.error("[discord] commands", e))
    return back("server_added")
  }
  return back("linked")
}
