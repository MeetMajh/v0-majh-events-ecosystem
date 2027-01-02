import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { shopifyAuthorizeUrl, shopifyConfigured } from "@/lib/shopify"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/shopify/oauth/start?store=<id>&shop=<name or name.myshopify.com> (migration 264): a store owner who also runs its business (or a
  platform admin) connects the store's own Shopify shop. The database checks the switch, the person and the shop name and makes a one-time
  state tied to that shop; then Shopify's consent page. Shopify answers at /api/shopify/oauth/callback.
*/
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const store = q.get("store") ?? ""
  const base = siteUrl()
  const back = `${base}/dashboard/store/${store}?tab=retail`
  if (!/^[0-9a-f-]{36}$/.test(store)) return NextResponse.redirect(`${base}/dashboard/store`)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent(`/dashboard/store/${store}?tab=retail`)}`)
  if (!shopifyConfigured()) return NextResponse.redirect(`${back}&shopify=not_configured#shopify`)
  const { data } = await supabase.rpc("shopify_connect_start", { p_store: store, p_shop: q.get("shop") ?? "" })
  const r = data as { ok: boolean; reason?: string; state?: string; shop?: string; scopes?: string } | null
  if (!r?.ok || !r.state || !r.shop) return NextResponse.redirect(`${back}&shopify=${encodeURIComponent(r?.reason ?? "error")}#shopify`)
  return NextResponse.redirect(shopifyAuthorizeUrl(r.shop, r.state, r.scopes ?? ""))
}
