import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { verifyWebhook } from "@/lib/shopify"

export const dynamic = "force-dynamic"

/*
  POST /api/shopify/webhooks (migration 264): Shopify's webhooks for MAJH's app, each signed with the app's secret (X-Shopify-Hmac-Sha256 over
  the raw body; anything else gets 401). app/uninstalled disconnects the shop. The three privacy webhooks every Shopify app must answer:
  customers/redact deletes that customer and the named orders from MAJH; customers/data_request tells the store's owners what MAJH holds;
  shop/redact (48 hours after removal) deletes the customers and sales that came from that shop.
*/
type Customer = { id?: number | string; email?: string | null; phone?: string | null }
export async function POST(request: Request) {
  const raw = await request.text()
  if (!verifyWebhook(raw, request.headers.get("x-shopify-hmac-sha256"))) return NextResponse.json({ error: "bad signature" }, { status: 401 })
  const topic = request.headers.get("x-shopify-topic") ?? ""
  let body: { shop_domain?: string; customer?: Customer; orders_to_redact?: Array<number | string>; data_request?: { id?: number | string } } = {}
  try { body = JSON.parse(raw) } catch { /* app/uninstalled and others still carry the shop in the header */ }
  const shop = (request.headers.get("x-shopify-shop-domain") ?? body.shop_domain ?? "").toLowerCase()
  const admin = createAdminClient()
  const c = body.customer ?? {}
  let result: unknown = null
  switch (topic) {
    case "app/uninstalled":
      result = (await admin.rpc("shopify_uninstalled", { p_shop: shop })).data; break
    case "customers/redact":
      result = (await admin.rpc("shopify_customer_redact", { p_shop: shop, p_customer: c.id == null ? "" : String(c.id), p_email: c.email ?? null,
        p_phone: c.phone ?? null, p_orders: (body.orders_to_redact ?? []).map(String) })).data; break
    case "customers/data_request":
      result = (await admin.rpc("shopify_customer_data_request", { p_shop: shop, p_customer: c.id == null ? "" : String(c.id), p_email: c.email ?? null,
        p_request: body.data_request?.id == null ? "" : String(body.data_request.id) })).data; break
    case "shop/redact":
      result = (await admin.rpc("shopify_shop_redact", { p_shop: shop })).data; break
    default:
      result = { ignored: topic }
  }
  return NextResponse.json({ ok: true, result })
}
