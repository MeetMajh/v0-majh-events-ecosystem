import { NextResponse } from "next/server"
import { after } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { exchangeCode, shopifyConfigured, subscribeUninstall, syncShop, validShop, verifyCallback } from "@/lib/shopify"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/*
  GET /api/shopify/oauth/callback?code&hmac&shop&state&timestamp (migration 264): Shopify's answer to a store's "Connect Shopify". The hmac,
  the shop name and the one-time state (made by shopify_connect_start for that shop) are all checked before the code is exchanged for an
  expiring offline token, kept only in core.store_integration_credentials by shopify_connect_complete. Then MAJH asks to be told if the app
  is removed, and reads the shop for the first time after answering.
*/
export async function GET(request: Request) {
  const url = new URL(request.url)
  const base = siteUrl()
  const admin = createAdminClient()
  const done = (store: string | null, outcome: string) =>
    NextResponse.redirect(store ? `${base}/dashboard/store/${store}?tab=retail&shopify=${encodeURIComponent(outcome)}#shopify` : `${base}/dashboard/store?shopify=${encodeURIComponent(outcome)}`)
  if (!shopifyConfigured()) return done(null, "not_configured")
  const shop = (url.searchParams.get("shop") ?? "").toLowerCase()
  if (!verifyCallback(url.searchParams) || !validShop(shop)) return done(null, "bad_signature")
  const state = url.searchParams.get("state") ?? ""
  const code = url.searchParams.get("code")
  if (!code) {
    const { data } = await admin.rpc("shopify_connect_complete", { p_state: state, p_shop: shop, p_access: "", p_refresh: null, p_expires: null, p_refresh_expires: null, p_scopes: [] })
    return done((data as { store?: string } | null)?.store ?? null, "cancelled")
  }
  try {
    const t = await exchangeCode(shop, code)
    const { data, error } = await admin.rpc("shopify_connect_complete", {
      p_state: state, p_shop: shop, p_access: t.access, p_refresh: t.refresh, p_expires: t.expiresAt, p_refresh_expires: t.refreshExpiresAt, p_scopes: t.scopes,
    })
    const r = data as { ok: boolean; reason?: string; store?: string; integration?: string; missing_scopes?: string[] } | null
    if (error || !r?.ok || !r.integration) return done(r?.store ?? null, r?.reason ?? "error")
    const integration = r.integration
    after(async () => {
      const problem = await subscribeUninstall(shop, t.access)
      if (problem) console.error("[shopify] uninstall webhook", shop, problem)
      await syncShop(integration).catch((err) => console.error("[shopify] first sync", shop, err))
    })
    return done(r.store ?? null, r.missing_scopes?.length ? "missing_scopes" : "connected")
  } catch (err) {
    console.error("[shopify oauth callback]", err)
    return done(null, "shopify_error")
  }
}
