import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { BOT_PERMISSIONS, discordConfig, oauthRedirectUri, signState } from "@/lib/discord/core"

/*
  Starts Discord sign-in for one of two things:
    mode=link     a player or staff member connects their Discord to their MAJH account (scope: identify);
    mode=install  an organizer adds the MAJH bot to their server for one tournament (scopes: bot, commands).
*/
export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const mode = url.searchParams.get("mode") === "install" ? "install" : "link"
  const tournament = url.searchParams.get("tournament") ?? undefined
  const back = url.searchParams.get("back") ?? undefined
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL(`/auth/login?redirect=${encodeURIComponent(url.pathname + url.search)}`, url.origin))
  const { appId, ready } = discordConfig()
  if (!ready || !appId) {
    return NextResponse.redirect(new URL(`${back ?? "/dashboard/profile"}?discord=not_set_up#discord`, url.origin))
  }
  if (mode === "install") {
    if (!tournament) return NextResponse.json({ error: "tournament required" }, { status: 400 })
    const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: tournament })
    if (can !== true) return NextResponse.redirect(new URL(`/dashboard/tournaments/${tournament}?discord=not_allowed`, url.origin))
  }
  const q = new URLSearchParams({
    client_id: appId,
    response_type: "code",
    redirect_uri: oauthRedirectUri(url.origin),
    state: signState({ mode, uid: user.id, t: tournament, back }),
    prompt: "consent",
    scope: mode === "install" ? "identify bot applications.commands" : "identify",
  })
  if (mode === "install") q.set("permissions", BOT_PERMISSIONS)
  return NextResponse.redirect(`https://discord.com/oauth2/authorize?${q}`)
}
