import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { squareCardLocation, squareExchangeCode, squareRevokeMerchant, squareTokenScopes } from "@/lib/square-connect"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/square/oauth/callback?code&state (or error) (migration 253): Square's answer to a store's "Connect Square". The state (one use,
  15 minutes, made by square_connect_start) names the store and the person; the code becomes the store's tokens, kept only in
  core.store_integration_credentials by square_connect_complete. The permissions saved are the ones Square says the token really has.
  A Square account already connected to another store is refused and its new grant revoked.
*/
export async function GET(request: Request) {
  const url = new URL(request.url)
  const base = siteUrl()
  const state = url.searchParams.get("state") ?? ""
  const code = url.searchParams.get("code")
  const admin = createAdminClient()
  const done = (store: string | null, outcome: string) =>
    NextResponse.redirect(store ? `${base}/dashboard/store/${store}?tab=retail&square=${encodeURIComponent(outcome)}#square` : `${base}/dashboard/store?square=${encodeURIComponent(outcome)}`)

  if (!code) {
    // Declined or cancelled on Square's page: use up the state so it can't be replayed, and go back to the store.
    const { data } = await admin.rpc("square_connect_complete", { p_state: state, p_merchant: "", p_access: "", p_refresh: null, p_expires: null, p_scopes: [], p_location: null, p_location_name: null })
    return done((data as { store?: string } | null)?.store ?? null, url.searchParams.get("error") === "access_denied" ? "declined" : "cancelled")
  }
  try {
    const t = await squareExchangeCode(code)
    const [scopes, location] = await Promise.all([squareTokenScopes(t.access_token).catch(() => t.scopes ?? []), squareCardLocation(t.access_token).catch(() => null)])
    const { data, error } = await admin.rpc("square_connect_complete", {
      p_state: state, p_merchant: t.merchant_id, p_access: t.access_token, p_refresh: t.refresh_token ?? null, p_expires: t.expires_at ?? null,
      p_scopes: scopes, p_location: location?.id ?? null, p_location_name: location?.name ?? null,
    })
    const r = data as { ok: boolean; reason?: string; store?: string; fee_permission?: boolean; location?: boolean } | null
    if (error || !r?.ok) {
      if (r?.reason === "merchant_on_another_store") await squareRevokeMerchant(t.merchant_id).catch(() => undefined)
      return done(r?.store ?? null, r?.reason ?? "error")
    }
    return done(r.store ?? null, !r.location ? "no_card_location" : !r.fee_permission ? "no_fee_permission" : "connected")
  } catch (err) {
    console.error("[square oauth callback]", err)
    return done(null, "square_error")
  }
}
