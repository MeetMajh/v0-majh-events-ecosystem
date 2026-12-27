import "server-only"
import { createAdminClient } from "@/lib/supabase/server"

/*
  MAJH's own Square account (migration 225). Plain HTTPS to Square's API (no SDK). Keys live only in Vercel:
  SQUARE_ENVIRONMENT (production | sandbox), SQUARE_APPLICATION_ID, SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID.
  Used only for stores whose selling business is MAJH Events (public.store_card_provider decides). Nothing here decides
  money: the store_order_square_* functions do, and an order is paid only when Square's own payment says COMPLETED for
  exactly the order's total.
*/

const SQUARE_VERSION = "2026-12-16"

export function squareConfigured(): boolean {
  return !!(process.env.SQUARE_ACCESS_TOKEN && process.env.SQUARE_LOCATION_ID)
}
export function squareLive(): boolean {
  return (process.env.SQUARE_ENVIRONMENT ?? "production") !== "sandbox"
}
function base() {
  return squareLive() ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com"
}

type SquareError = { category?: string; code?: string; detail?: string; field?: string }

async function sq<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  if (!squareConfigured()) throw new Error("Square isn't set up (SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID)")
  const res = await fetch(base() + path, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`,
      "Square-Version": SQUARE_VERSION,
      "Content-Type": "application/json",
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  })
  const json = (await res.json().catch(() => ({}))) as T & { errors?: SquareError[] }
  if (!res.ok || (json.errors && json.errors.length)) {
    const e = json.errors?.[0]
    throw new Error(e ? `${e.code ?? e.category}: ${e.detail ?? ""}`.trim() : `Square answered ${res.status}`)
  }
  return json
}

type Money = { amount: number; currency: string }

/** The account and location the keys point at (admin check). */
export async function squareCheck() {
  const r = await sq<{ locations?: Array<{ id: string; name: string; status: string; currency: string; country: string; capabilities?: string[] }> }>("/v2/locations")
  const loc = (r.locations ?? []).find((l) => l.id === process.env.SQUARE_LOCATION_ID)
  return {
    environment: squareLive() ? "production" : "sandbox",
    location_found: !!loc,
    location: loc ? { name: loc.name, status: loc.status, currency: loc.currency, country: loc.country, can_take_cards: (loc.capabilities ?? []).includes("CREDIT_CARD_PROCESSING") } : null,
    locations_on_account: (r.locations ?? []).length,
  }
}

/** A Square-hosted checkout page for one MAJH store order; tax is its own line so Square's total equals ours. */
export async function createSquarePaymentLink(p: {
  orderId: string; number: string; storeName: string; redirectUrl: string; buyerEmail?: string | null
  lines: Array<{ name: string; qty: number; unit_price_cents: number }>; taxCents: number; jurisdiction: string | null
}) {
  const line_items = p.lines.map((l) => ({
    name: l.name.slice(0, 500), quantity: String(l.qty), base_price_money: { amount: l.unit_price_cents, currency: "USD" } as Money,
  }))
  if (p.taxCents > 0) {
    line_items.push({ name: `Sales tax${p.jurisdiction ? ` (${p.jurisdiction})` : ""}`, quantity: "1", base_price_money: { amount: p.taxCents, currency: "USD" } })
  }
  const r = await sq<{ payment_link: { id: string; url: string; order_id: string }; related_resources?: { orders?: Array<{ id: string; total_money?: Money }> } }>(
    "/v2/online-checkout/payment-links",
    {
      method: "POST",
      body: {
        idempotency_key: `so_${p.orderId}`,
        order: { location_id: process.env.SQUARE_LOCATION_ID, reference_id: p.number, line_items },
        checkout_options: { redirect_url: p.redirectUrl, ask_for_shipping_address: false, allow_tipping: false },
        ...(p.buyerEmail ? { pre_populated_data: { buyer_email: p.buyerEmail } } : {}),
        payment_note: `${p.storeName}: order ${p.number}`,
      },
    },
  )
  const total = r.related_resources?.orders?.find((o) => o.id === r.payment_link.order_id)?.total_money?.amount ?? null
  return { id: r.payment_link.id, url: r.payment_link.url, squareOrderId: r.payment_link.order_id, totalCents: total }
}

/** Ask Square whether an order was paid, and record it once if so. Safe to call any number of times. */
export async function confirmSquareOrder(orderId: string, squareOrderId: string) {
  const { order } = await sq<{ order: { id: string; reference_id?: string; tenders?: Array<{ id: string; payment_id?: string }> } }>(`/v2/orders/${encodeURIComponent(squareOrderId)}`)
  const tender = (order.tenders ?? [])[0]
  if (!tender) return { ok: false, reason: "not_paid" as const }
  const { payment } = await sq<{ payment: { id: string; status: string; amount_money?: Money; total_money?: Money; order_id?: string } }>(
    `/v2/payments/${encodeURIComponent(tender.payment_id ?? tender.id)}`,
  )
  if (payment.order_id && payment.order_id !== squareOrderId) return { ok: false, reason: "order_mismatch" as const }
  if (payment.status !== "COMPLETED") return { ok: false, reason: "not_paid" as const, status: payment.status }
  const { data, error } = await createAdminClient().rpc("store_order_square_paid", {
    p_order: orderId, p_square_order: squareOrderId, p_payment: payment.id,
    p_amount_cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? null, p_live: squareLive(),
  })
  if (error) return { ok: false, reason: error.message }
  return data as { ok: boolean; reason?: string; number?: string; duplicate?: boolean }
}

/** Refund a Square payment once per order (idempotency key per order). */
export async function refundSquarePayment(orderId: string, paymentId: string, amountCents: number, reason: string) {
  const { refund } = await sq<{ refund: { id: string; status: string } }>("/v2/refunds", {
    method: "POST",
    body: { idempotency_key: `sr_${orderId}`, payment_id: paymentId, amount_money: { amount: amountCents, currency: "USD" }, reason: reason.slice(0, 192) },
  })
  if (refund.status === "REJECTED" || refund.status === "FAILED") throw new Error(`Square ${refund.status.toLowerCase()} the refund`)
  return refund
}

/** Sweep: ask Square about every Square order still waiting (missed returns). */
export async function sweepSquareOrders() {
  const admin = createAdminClient()
  const { data } = await admin.rpc("store_orders_square_open")
  const open = (data as Array<{ id: string; square_order_id: string }> | null) ?? []
  let paid = 0, failed = 0
  for (const o of open) {
    try {
      const r = await confirmSquareOrder(o.id, o.square_order_id)
      if (r.ok && !("duplicate" in r && r.duplicate)) paid++
    } catch { failed++ }
  }
  return { checked: open.length, paid, failed }
}
