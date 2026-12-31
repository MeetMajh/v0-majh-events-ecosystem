import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { squareAuthorizeUrl, squareConnectConfigured } from "@/lib/square-connect"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/square/oauth/start?store=<id> (migration 253): a store owner who is a business admin (or a platform admin) connects the store's
  own Square account. The database makes a one-time state (square_connect_start: switch, permission, business named) and lists the
  permissions to ask for; then Square's consent page. Square sends the answer to /api/square/oauth/callback.
*/
export async function GET(request: Request) {
  const store = new URL(request.url).searchParams.get("store") ?? ""
  const base = siteUrl()
  const back = `${base}/dashboard/store/${store}?tab=retail`
  if (!/^[0-9a-f-]{36}$/.test(store)) return NextResponse.redirect(`${base}/dashboard/store`)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent(`/dashboard/store/${store}?tab=retail`)}`)
  if (!squareConnectConfigured()) return NextResponse.redirect(`${back}&square=not_configured#square`)
  const { data } = await supabase.rpc("square_connect_start", { p_store: store })
  const r = data as { ok: boolean; reason?: string; state?: string; scopes?: string } | null
  if (!r?.ok || !r.state) return NextResponse.redirect(`${back}&square=${encodeURIComponent(r?.reason ?? "error")}#square`)
  return NextResponse.redirect(squareAuthorizeUrl(r.state, r.scopes ?? ""))
}
