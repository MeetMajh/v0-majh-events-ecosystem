import "server-only"
import crypto from "node:crypto"
import { createAdminClient } from "@/lib/supabase/server"

/*
  Stores take card payments into their own Square accounts (migration 253). A store connects its Square account to MAJH's Square app
  (OAuth); its card orders are charged with ITS token on ITS location, and Square takes MAJH's checkout fee (app_fee_money) into
  MAJH's account. Keys only in Vercel: SQUARE_APPLICATION_ID, SQUARE_APPLICATION_SECRET, SQUARE_WEBHOOK_SIGNATURE_KEY (and
  SQUARE_ENVIRONMENT). Store tokens live only in core.store_integration_credentials and pass through this server, never a browser.
  The database decides everything (square_connect_*, store_order_square_*); this file only talks to Square.
*/

const SQUARE_VERSION = "2026-12-16"
export const SQUARE_OAUTH_CALLBACK = "https://majhevents.com/api/square/oauth/callback"
export const SQUARE_WEBHOOK_URL = "https://majhevents.com/api/square/webhook"

const live = () => (process.env.SQUARE_ENVIRONMENT ?? "production") !== "sandbox"
const base = () => (live() ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com")

export function squareConnectConfigured(): boolean {
  return !!(process.env.SQUARE_APPLICATION_ID && process.env.SQUARE_APPLICATION_SECRET)
}

type SquareError = { category?: string; code?: string; detail?: string }
async function sqAs<T>(token: string | null, path: string, init?: { method?: string; body?: unknown; auth?: string }): Promise<T> {
  const res = await fetch(base() + path, {
    method: init?.method ?? "GET",
    headers: {
      ...(init?.auth ? { Authorization: init.auth } : token ? { Authorization: `Bearer ${token}` } : {}),
      "Square-Version": SQUARE_VERSION, "Content-Type": "application/json",
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  })
  const json = (await res.json().catch(() => ({}))) as T & { errors?: SquareError[]; message?: string }
  if (!res.ok || (json.errors && json.errors.length)) {
    const e = json.errors?.[0]
    throw new Error(e ? `${e.code ?? e.category}: ${e.detail ?? ""}`.trim() : json.message ?? `Square answered ${res.status}`)
  }
  return json
}

/** Square's consent page for one store (the state ties the answer back to the store and the person, once). */
export function squareAuthorizeUrl(state: string, scopes: string): string {
  const q = new URLSearchParams({ client_id: process.env.SQUARE_APPLICATION_ID!, scope: scopes, session: "false", state, redirect_uri: SQUARE_OAUTH_CALLBACK })
  return `${base()}/oauth2/authorize?${q.toString()}`
}

type TokenAnswer = { access_token: string; refresh_token?: string; expires_at?: string; merchant_id: string; scopes?: string[] }
export async function squareExchangeCode(code: string): Promise<TokenAnswer> {
  return sqAs<TokenAnswer>(null, "/oauth2/token", { method: "POST", body: {
    client_id: process.env.SQUARE_APPLICATION_ID, client_secret: process.env.SQUARE_APPLICATION_SECRET,
    code, grant_type: "authorization_code", redirect_uri: SQUARE_OAUTH_CALLBACK,
  } })
}
export async function squareRefresh(refreshToken: string): Promise<TokenAnswer> {
  return sqAs<TokenAnswer>(null, "/oauth2/token", { method: "POST", body: {
    client_id: process.env.SQUARE_APPLICATION_ID, client_secret: process.env.SQUARE_APPLICATION_SECRET,
    refresh_token: refreshToken, grant_type: "refresh_token",
  } })
}
/** What the token may really do (Square's own answer, not what we asked for). */
export async function squareTokenScopes(token: string): Promise<string[]> {
  const r = await sqAs<{ scopes?: string[] }>(null, "/oauth2/token/status", { method: "POST", auth: `Bearer ${token}` })
  return r.scopes ?? []
}
export async function squareRevokeMerchant(merchantId: string) {
  return sqAs<{ success?: boolean }>(null, "/oauth2/revoke", { method: "POST", auth: `Client ${process.env.SQUARE_APPLICATION_SECRET}`,
    body: { client_id: process.env.SQUARE_APPLICATION_ID, merchant_id: merchantId } })
}

/** The store's main location if it takes cards, else its first active location that does. */
export async function squareCardLocation(token: string): Promise<{ id: string; name: string } | null> {
  const [{ merchant }, { locations }] = await Promise.all([
    sqAs<{ merchant?: { main_location_id?: string } }>(token, "/v2/merchants/me"),
    sqAs<{ locations?: Array<{ id: string; name: string; status: string; currency: string; capabilities?: string[] }> }>(token, "/v2/locations"),
  ])
  const ok = (locations ?? []).filter((l) => l.status === "ACTIVE" && l.currency === "USD" && (l.capabilities ?? []).includes("CREDIT_CARD_PROCESSING"))
  const main = ok.find((l) => l.id === merchant?.main_location_id) ?? ok[0]
  return main ? { id: main.id, name: main.name } : null
}

type Money = { amount: number; currency: string }

/** A Square checkout page on the STORE's account; MAJH's fee rides on it as app_fee_money. */
export async function createConnectPaymentLink(p: {
  token: string; location: string; orderId: string; number: string; storeName: string; redirectUrl: string; buyerEmail?: string | null
  lines: Array<{ name: string; qty: number; unit_price_cents: number }>; taxCents: number; jurisdiction: string | null; feeCents: number
}) {
  const line_items = p.lines.map((l) => ({ name: l.name.slice(0, 500), quantity: String(l.qty), base_price_money: { amount: l.unit_price_cents, currency: "USD" } as Money }))
  if (p.taxCents > 0) line_items.push({ name: `Sales tax${p.jurisdiction ? ` (${p.jurisdiction})` : ""}`, quantity: "1", base_price_money: { amount: p.taxCents, currency: "USD" } })
  const r = await sqAs<{ payment_link: { id: string; url: string; order_id: string }; related_resources?: { orders?: Array<{ id: string; total_money?: Money }> } }>(
    p.token, "/v2/online-checkout/payment-links", { method: "POST", body: {
      idempotency_key: `sc_${p.orderId}`,
      order: { location_id: p.location, reference_id: p.number, line_items },
      checkout_options: {
        redirect_url: p.redirectUrl, ask_for_shipping_address: false, allow_tipping: false,
        ...(p.feeCents > 0 ? { app_fee_money: { amount: p.feeCents, currency: "USD" } } : {}),
      },
      ...(p.buyerEmail ? { pre_populated_data: { buyer_email: p.buyerEmail } } : {}),
      payment_note: `${p.storeName}: order ${p.number} (via MAJH)`,
    } })
  const total = r.related_resources?.orders?.find((o) => o.id === r.payment_link.order_id)?.total_money?.amount ?? null
  return { id: r.payment_link.id, url: r.payment_link.url, squareOrderId: r.payment_link.order_id, totalCents: total }
}

type Payment = { id: string; status: string; order_id?: string; amount_money?: Money; total_money?: Money; app_fee_money?: Money }

/** Ask the store's Square account whether an order was paid, and record it once. Safe to repeat. */
export async function confirmConnectOrder(orderId: string) {
  const admin = createAdminClient()
  const { data: t } = await admin.rpc("store_order_square_connect_token", { p_order: orderId })
  const tok = t as { ok: boolean; access_token: string | null; square_order: string | null; fee_cents: number } | null
  if (!tok?.ok || !tok.access_token || !tok.square_order) return { ok: false, reason: "not_connected" }
  const { order } = await sqAs<{ order: { tenders?: Array<{ id: string; payment_id?: string }> } }>(tok.access_token, `/v2/orders/${encodeURIComponent(tok.square_order)}`)
  const tender = (order.tenders ?? [])[0]
  if (!tender) return { ok: false, reason: "not_paid" }
  const { payment } = await sqAs<{ payment: Payment }>(tok.access_token, `/v2/payments/${encodeURIComponent(tender.payment_id ?? tender.id)}`)
  if (payment.order_id && payment.order_id !== tok.square_order) return { ok: false, reason: "order_mismatch" }
  if (payment.status !== "COMPLETED") return { ok: false, reason: "not_paid" }
  const { data, error } = await admin.rpc("store_order_square_paid", {
    p_order: orderId, p_square_order: tok.square_order, p_payment: payment.id,
    p_amount_cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? null, p_live: live(),
  })
  if (error) return { ok: false, reason: error.message }
  return data as { ok: boolean; reason?: string; number?: string; duplicate?: boolean }
}

/** Refund on the store's account once per order; MAJH's fee goes back with it (app_fee_money on the refund). */
export async function refundConnectPayment(orderId: string, amountCents: number, reason: string) {
  const { data: t } = await createAdminClient().rpc("store_order_square_connect_token", { p_order: orderId })
  const tok = t as { ok: boolean; access_token: string | null; payment: string | null; fee_cents: number; total_cents: number } | null
  if (!tok?.access_token || !tok.payment) throw new Error("The store's Square account isn't connected any more; refund it in Square")
  const fee = amountCents >= tok.total_cents ? tok.fee_cents : Math.floor((tok.fee_cents * amountCents) / Math.max(1, tok.total_cents))
  const { refund } = await sqAs<{ refund: { id: string; status: string } }>(tok.access_token, "/v2/refunds", { method: "POST", body: {
    idempotency_key: `scr_${orderId}`, payment_id: tok.payment, amount_money: { amount: amountCents, currency: "USD" },
    ...(fee > 0 ? { app_fee_money: { amount: fee, currency: "USD" } } : {}), reason: reason.slice(0, 192),
  } })
  if (refund.status === "REJECTED" || refund.status === "FAILED") throw new Error(`Square ${refund.status.toLowerCase()} the refund`)
  return refund
}

/** Keep every store's token fresh (Square access tokens last 30 days). Called by the 5-minute Square sweep. */
export async function refreshSquareConnections() {
  if (!squareConnectConfigured()) return { skipped: true }
  const admin = createAdminClient()
  const { data } = await admin.rpc("square_connections_due")
  const due = (data as Array<{ integration: string; refresh_token: string }> | null) ?? []
  let refreshed = 0
  for (const d of due) {
    try {
      const t = await squareRefresh(d.refresh_token)
      await admin.rpc("square_tokens_saved", { p_integration: d.integration, p_access: t.access_token, p_refresh: t.refresh_token ?? null, p_expires: t.expires_at ?? null, p_error: null })
      refreshed++
    } catch (err) {
      await admin.rpc("square_tokens_saved", { p_integration: d.integration, p_access: null, p_refresh: null, p_expires: null,
        p_error: `Couldn't refresh the Square connection: ${err instanceof Error ? err.message : "Square error"}` })
    }
  }
  return { due: due.length, refreshed }
}

/** Square signs each webhook: base64 HMAC-SHA256 of the notification URL followed by the raw body, with the subscription's key. */
export function squareWebhookValid(rawBody: string, signature: string | null): boolean {
  const key = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY
  if (!key || !signature) return false
  const expected = crypto.createHmac("sha256", key).update(SQUARE_WEBHOOK_URL + rawBody).digest("base64")
  const a = Buffer.from(expected), b = Buffer.from(signature)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
