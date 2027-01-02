import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { confirmConnectOrder, refreshSquareConnections } from "@/lib/square-connect"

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
  const { payment } = await sq<{ payment: SquarePayment }>(
    `/v2/payments/${encodeURIComponent(tender.payment_id ?? tender.id)}`,
  )
  if (payment.order_id && payment.order_id !== squareOrderId) return { ok: false, reason: "order_mismatch" as const }
  if (payment.status !== "COMPLETED") return { ok: false, reason: "not_paid" as const, status: payment.status }
  const { data, error } = await createAdminClient().rpc("store_order_square_paid", {
    p_order: orderId, p_square_order: squareOrderId, p_payment: payment.id,
    p_amount_cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? null, p_live: squareLive(),
  })
  if (error) return { ok: false, reason: error.message }
  const placed = data as { ok: boolean; reason?: string; number?: string; duplicate?: boolean }
  if (placed?.ok) await recordSquareFee(orderId, "payment", payment.id, payment.processing_fee).catch(() => null) // else the sweep books it
  return placed
}

type SquarePayment = { id: string; status: string; amount_money?: Money; total_money?: Money; order_id?: string; processing_fee?: ProcessingFee[] }
type ProcessingFee = { amount_money?: Money; type?: string }

/*
  Square's processing fee (migration 234): the real amount Square reports, never an estimate. It can appear a little after the payment
  completes, so an empty list means "not yet" and the sweep asks again. On a refund, Square reports any fee it returns as negative.
*/
async function recordSquareFee(orderId: string, kind: "payment" | "refund", ref: string, fees: ProcessingFee[] | undefined) {
  if (!fees || fees.length === 0) return { ok: false, reason: "not_reported_yet" }
  const cents = fees.reduce((t, f) => t + (f.amount_money?.amount ?? 0), 0)
  const { data } = await createAdminClient().rpc("store_order_processor_fee", { p_order: orderId, p_kind: kind, p_fee_cents: cents, p_ref: ref })
  return data as { ok: boolean; reason?: string }
}

/* Sweep: Square fees not booked yet (payments, and refunds older than a day that report no returned fee count as 0 returned). */
async function sweepSquareFees() {
  const { data } = await createAdminClient().rpc("store_orders_square_fees_due")
  const due = (data as Array<{ id: string; kind: "payment" | "refund"; ref: string; at: string }> | null) ?? []
  let booked = 0
  for (const d of due) {
    try {
      if (d.kind === "payment") {
        const { payment } = await sq<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(d.ref)}`)
        if ((await recordSquareFee(d.id, "payment", payment.id, payment.processing_fee))?.ok) booked++
      } else {
        const { refund } = await sq<{ refund: { id: string; status: string; processing_fee?: ProcessingFee[] } }>(`/v2/refunds/${encodeURIComponent(d.ref)}`)
        if (refund.status !== "COMPLETED") continue
        const oldEnough = Date.now() - new Date(d.at).getTime() > 24 * 3600 * 1000
        const fees = refund.processing_fee && refund.processing_fee.length > 0 ? refund.processing_fee : oldEnough ? [] as ProcessingFee[] : undefined
        if (fees === undefined) continue
        const r = fees.length === 0
          ? (await createAdminClient().rpc("store_order_processor_fee", { p_order: d.id, p_kind: "refund", p_fee_cents: 0, p_ref: refund.id })).data as { ok: boolean }
          : await recordSquareFee(d.id, "refund", refund.id, fees)
        if (r?.ok) booked++
      }
    } catch { /* asked again on the next sweep */ }
  }
  return { due: due.length, booked }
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
  const open = (data as Array<{ id: string; square_order_id: string; route?: string }> | null) ?? []
  let paid = 0, failed = 0
  for (const o of open) {
    try {
      const r = o.route === "square_connect" ? await confirmConnectOrder(o.id) : await confirmSquareOrder(o.id, o.square_order_id)
      if (r.ok && !("duplicate" in r && r.duplicate)) paid++
    } catch { failed++ }
  }
  return { checked: open.length, paid, failed, fees: await sweepSquareFees(), sponsorships: await sweepSponsorshipOrders(), memberships: await sweepMembershipCheckouts(),
    connections: await refreshSquareConnections().catch((e) => ({ error: e instanceof Error ? e.message : "refresh failed" })) }
}

/* ------------------------------------------------------------------ sponsorships (migration 245)
  A sponsor pays MAJH Events for a placement order on MAJH's Square checkout. The order is paid only when Square's payment is COMPLETED
  for exactly the order's price (placement_order_square_paid); a mismatch raises a critical alert instead. Idempotency per order:
  sp_<order> for the link, spr_<order> for the refund. */

export async function createSponsorshipPaymentLink(p: { orderId: string; number: string; sponsorName: string; label: string; priceCents: number; redirectUrl: string; buyerEmail?: string | null }) {
  const r = await sq<{ payment_link: { id: string; url: string; order_id: string } }>("/v2/online-checkout/payment-links", {
    method: "POST",
    body: {
      idempotency_key: `sp_${p.orderId}`,
      order: {
        location_id: process.env.SQUARE_LOCATION_ID, reference_id: p.number,
        line_items: [{ name: `Sponsorship ${p.number}: ${p.label}`.slice(0, 500), quantity: "1", base_price_money: { amount: p.priceCents, currency: "USD" } }],
      },
      checkout_options: { redirect_url: p.redirectUrl, ask_for_shipping_address: false, allow_tipping: false },
      ...(p.buyerEmail ? { pre_populated_data: { buyer_email: p.buyerEmail } } : {}),
      payment_note: `${p.sponsorName}: sponsorship ${p.number}`,
    },
  })
  return { id: r.payment_link.id, url: r.payment_link.url, squareOrderId: r.payment_link.order_id }
}

/** Ask Square whether a sponsorship was paid and record it once (and its fee when Square reports it). Safe to repeat. */
export async function confirmSponsorshipOrder(orderId: string, squareOrderId: string) {
  const { order } = await sq<{ order: { id: string; tenders?: Array<{ id: string; payment_id?: string }> } }>(`/v2/orders/${encodeURIComponent(squareOrderId)}`)
  const tender = (order.tenders ?? [])[0]
  if (!tender) return { ok: false, reason: "not_paid" }
  const { payment } = await sq<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(tender.payment_id ?? tender.id)}`)
  if (payment.order_id && payment.order_id !== squareOrderId) return { ok: false, reason: "order_mismatch" }
  if (payment.status !== "COMPLETED") return { ok: false, reason: "not_paid" }
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("placement_order_square_paid", {
    p_order: orderId, p_square_order: squareOrderId, p_payment: payment.id,
    p_amount_cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? null, p_live: squareLive(),
  })
  if (error) return { ok: false, reason: error.message }
  const res = data as { ok: boolean; reason?: string; duplicate?: boolean; number?: string }
  if (res?.ok && payment.processing_fee && payment.processing_fee.length > 0) {
    const cents = payment.processing_fee.reduce((t, f) => t + (f.amount_money?.amount ?? 0), 0)
    await admin.rpc("placement_order_processor_fee", { p_order: orderId, p_fee_cents: cents, p_ref: payment.id })
  }
  return res
}

/** Refund a sponsorship's Square payment once, then close the order (books reversed, shares cancelled). */
export async function refundSponsorshipPayment(orderId: string, paymentId: string, amountCents: number, reason: string) {
  const { refund } = await sq<{ refund: { id: string; status: string } }>("/v2/refunds", {
    method: "POST",
    body: { idempotency_key: `spr_${orderId}`, payment_id: paymentId, amount_money: { amount: amountCents, currency: "USD" }, reason: reason.slice(0, 192) },
  })
  if (refund.status === "REJECTED" || refund.status === "FAILED") throw new Error(`Square ${refund.status.toLowerCase()} the refund`)
  const { data, error } = await createAdminClient().rpc("placement_order_square_refunded", { p_order: orderId, p_refund: refund.id })
  if (error) throw new Error(error.message)
  return data as { ok: boolean; reason?: string }
}

/** Sweep: sponsorships waiting on Square (buyers who never came back) and Square fees not booked yet. */
async function sweepSponsorshipOrders() {
  const { data } = await createAdminClient().rpc("placement_orders_square_open")
  const open = (data as Array<{ id: string; square_order_id: string; paid: boolean; square_payment_id: string | null; fee_due: boolean }> | null) ?? []
  let paid = 0, fees = 0
  for (const o of open) {
    try {
      if (!o.paid) {
        const r = await confirmSponsorshipOrder(o.id, o.square_order_id)
        if (r.ok && !r.duplicate) paid++
      } else if (o.fee_due && o.square_payment_id) {
        const { payment } = await sq<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(o.square_payment_id)}`)
        if (payment.processing_fee && payment.processing_fee.length > 0) {
          const cents = payment.processing_fee.reduce((t, f) => t + (f.amount_money?.amount ?? 0), 0)
          await createAdminClient().rpc("placement_order_processor_fee", { p_order: o.id, p_fee_cents: cents, p_ref: payment.id })
          fees++
        }
      }
    } catch { /* asked again on the next sweep */ }
  }
  return { checked: open.length, paid, fees }
}

/* ------------------------------------------------------------------ memberships (migration 261)
  A member buys or renews a tier of one of MAJH Events' own membership programs on MAJH's Square checkout. Paid only when Square's payment
  is COMPLETED for exactly the quoted total (membership_checkout_square_paid); idempotency mc_<checkout>. Refunds go through finance. */

export async function createMembershipPaymentLink(p: { checkoutId: string; program: string; tier: string; period: string; totalCents: number; taxCents: number; redirectUrl: string; buyerEmail?: string | null }) {
  const base = p.totalCents - p.taxCents
  const line_items: Array<Record<string, unknown>> = [{ name: `${p.program}: ${p.tier} (one ${p.period})`.slice(0, 500), quantity: "1", base_price_money: { amount: base, currency: "USD" } }]
  if (p.taxCents > 0) line_items.push({ name: "Tax", quantity: "1", base_price_money: { amount: p.taxCents, currency: "USD" } })
  const r = await sq<{ payment_link: { id: string; url: string; order_id: string } }>("/v2/online-checkout/payment-links", {
    method: "POST",
    body: {
      idempotency_key: `mc_${p.checkoutId}`,
      order: { location_id: process.env.SQUARE_LOCATION_ID, reference_id: `member-${p.checkoutId.slice(0, 8)}`, line_items },
      checkout_options: { redirect_url: p.redirectUrl, ask_for_shipping_address: false, allow_tipping: false },
      ...(p.buyerEmail ? { pre_populated_data: { buyer_email: p.buyerEmail } } : {}),
      payment_note: `Membership ${p.tier} (${p.period})`,
    },
  })
  return { id: r.payment_link.id, url: r.payment_link.url, squareOrderId: r.payment_link.order_id }
}

/** Ask Square whether a membership checkout was paid and record it once (and its fee when Square reports it). Safe to repeat. */
export async function confirmMembershipCheckout(checkoutId: string, squareOrderId: string) {
  const { order } = await sq<{ order: { id: string; tenders?: Array<{ id: string; payment_id?: string }> } }>(`/v2/orders/${encodeURIComponent(squareOrderId)}`)
  const tender = (order.tenders ?? [])[0]
  if (!tender) return { ok: false, reason: "not_paid" }
  const { payment } = await sq<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(tender.payment_id ?? tender.id)}`)
  if (payment.order_id && payment.order_id !== squareOrderId) return { ok: false, reason: "order_mismatch" }
  if (payment.status !== "COMPLETED") return { ok: false, reason: "not_paid" }
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("membership_checkout_square_paid", {
    p_checkout: checkoutId, p_square_order: squareOrderId, p_payment: payment.id,
    p_amount_cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? null, p_live: squareLive(),
  })
  if (error) return { ok: false, reason: error.message }
  const res = data as { ok: boolean; reason?: string; duplicate?: boolean }
  if (res?.ok && payment.processing_fee && payment.processing_fee.length > 0) {
    const cents = payment.processing_fee.reduce((t, f) => t + (f.amount_money?.amount ?? 0), 0)
    await admin.rpc("membership_checkout_processor_fee", { p_checkout: checkoutId, p_fee_cents: cents, p_ref: payment.id })
  }
  return res
}

/** Sweep: membership checkouts waiting on Square (members who never came back) and fees not booked yet. */
export async function sweepMembershipCheckouts() {
  const { data } = await createAdminClient().rpc("membership_checkouts_open")
  const open = (data as Array<{ id: string; square_order_id: string; paid: boolean; square_payment_id: string | null; fee_due: boolean }> | null) ?? []
  let paid = 0, fees = 0
  for (const c of open) {
    try {
      if (!c.paid) {
        const r = await confirmMembershipCheckout(c.id, c.square_order_id)
        if (r.ok && !r.duplicate) paid++
      } else if (c.fee_due && c.square_payment_id) {
        const { payment } = await sq<{ payment: SquarePayment }>(`/v2/payments/${encodeURIComponent(c.square_payment_id)}`)
        if (payment.processing_fee && payment.processing_fee.length > 0) {
          const cents = payment.processing_fee.reduce((t, f) => t + (f.amount_money?.amount ?? 0), 0)
          await createAdminClient().rpc("membership_checkout_processor_fee", { p_checkout: c.id, p_fee_cents: cents, p_ref: payment.id })
          fees++
        }
      }
    } catch { /* asked again on the next sweep */ }
  }
  return { checked: open.length, paid, fees }
}
