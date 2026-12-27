import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { siteUrl } from "@/lib/site-url"
import type { StoreOrderRoute } from "@/lib/stores/payments"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"
import { createSquarePaymentLink, squareConfigured } from "@/lib/square"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/checkout { store, items: [{product, qty}], method: "wallet" | "card" } (migration 202)
  The order is priced and recorded by public.store_order_place with the buyer's own session (tax from the store's tax place,
  stock reserved). Wallet orders are paid and booked inside that one call. Card orders get a Stripe Checkout page whose
  amount is the order's total; the webhook (metadata type "store_order") marks it paid only if Stripe's amount matches.
  Migration 220: store_order_card_target decides where the card is charged. For a business with its own connected Stripe
  account the session is created ON that account (a direct charge, the store is the merchant of record) with MAJH's fee as
  the application fee; the buyer comes back through /api/stores/checkout/return, which confirms the session with Stripe.
*/
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { store?: string; items?: Array<{ product: string; qty: number }>; method?: string } | null
  if (!body?.store || !Array.isArray(body.items) || !["wallet", "card"].includes(body.method ?? "")) {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  // Card provider per store (migration 225): MAJH's own stores use MAJH's Square account; Stripe only if its switch runs (223).
  let provider: string | null = null
  if (body.method === "card") {
    const { data: prov } = await supabase.rpc("store_card_provider", { p_store: body.store })
    provider = (prov as string | null) ?? null
    if (provider === "square" && !squareConfigured()) provider = null
    if (!provider || (provider === "stripe" && !(await cardPaymentsAllowed()))) return NextResponse.json({ ok: false, reason: CARD_PAUSED_MESSAGE }, { status: 409 })
  }
  const { data, error } = await supabase.rpc("store_order_place", {
    p_store: body.store,
    p_items: body.items.map((i) => ({ product: i.product, qty: Math.trunc(Number(i.qty)) })),
    p_method: body.method,
  })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const placed = data as { ok: boolean; reason?: string; order?: string; number?: string; status?: string; total_cents?: number; tax_cents?: number
    store_name?: string; slug?: string; lines?: Array<{ name: string; qty: number; unit_price_cents: number }> }
  if (!placed?.ok) return NextResponse.json(placed ?? { ok: false }, { status: 400 })
  if (body.method === "wallet") return NextResponse.json(placed)

  const admin = createAdminClient()
  if (provider === "square") {
    try {
      const { data: t } = await admin.rpc("store_order_square_target", { p_order: placed.order })
      const target = t as { ok: boolean; reason?: string; existing?: boolean; url?: string; number?: string; store_name?: string
        lines?: Array<{ name: string; qty: number; unit_price_cents: number }>; tax_cents?: number; total_cents?: number; jurisdiction?: string | null } | null
      if (!target?.ok) throw new Error(target?.reason ?? "could not start the Square checkout")
      if (target.existing && target.url) return NextResponse.json({ ...placed, url: target.url })
      const origin = request.headers.get("origin") || siteUrl()
      const link = await createSquarePaymentLink({
        orderId: placed.order!, number: target.number!, storeName: target.store_name ?? placed.store_name ?? "MAJH",
        redirectUrl: `${origin}/api/stores/checkout/square-return?order=${placed.order}`, buyerEmail: user.email ?? null,
        lines: target.lines ?? [], taxCents: target.tax_cents ?? 0, jurisdiction: target.jurisdiction ?? null,
      })
      if (link.totalCents != null && link.totalCents !== target.total_cents) {
        await admin.rpc("store_order_card_expired", { p_order: placed.order })
        return NextResponse.json({ ok: false, reason: "The card total didn't match the order. Nothing was charged; please try again." }, { status: 500 })
      }
      await admin.rpc("store_order_square_link", { p_order: placed.order, p_link: link.id, p_square_order: link.squareOrderId, p_url: link.url })
      return NextResponse.json({ ...placed, url: link.url })
    } catch (err) {
      await admin.rpc("store_order_card_expired", { p_order: placed.order })
      return NextResponse.json({ ok: false, reason: `Card payment isn't available right now (${err instanceof Error ? err.message : "Square error"}). Nothing was charged.` }, { status: 502 })
    }
  }

  // card: a Stripe Checkout page for exactly this order, on the store's own account when it has one
  try {
    const { data: target, error: targetError } = await admin.rpc("store_order_card_target", { p_order: placed.order })
    const route = target as StoreOrderRoute | null
    if (targetError || !route?.ok) throw new Error(targetError?.message ?? "could not decide where to charge")
    const on = route.route === "direct" && route.account ? { stripeAccount: route.account } : {}
    const origin = request.headers.get("origin") || siteUrl()
    const lines = (placed.lines ?? []).map((l) => ({
      price_data: { currency: "usd", product_data: { name: l.name }, unit_amount: l.unit_price_cents }, quantity: l.qty,
    }))
    if ((placed.tax_cents ?? 0) > 0) {
      lines.push({ price_data: { currency: "usd", product_data: { name: "Sales tax" }, unit_amount: placed.tax_cents! }, quantity: 1 })
    }
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: user.email ?? undefined,
      line_items: lines,
      payment_intent_data: {
        description: `${placed.store_name}: order ${placed.number}`,
        metadata: { type: "store_order", order_id: placed.order! },
        ...(route.route === "direct" && route.fee_cents > 0 ? { application_fee_amount: route.fee_cents } : {}),
      },
      metadata: { type: "store_order", order_id: placed.order!, store_id: body.store, user_id: user.id, route: route.route },
      success_url: `${origin}/api/stores/checkout/return?order=${placed.order}&session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/stores/${placed.slug}?unpaid=${encodeURIComponent(placed.number!)}`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    }, { idempotencyKey: `store_order_${placed.order}`, ...on })
    if (session.amount_total !== placed.total_cents) {
      await stripe.checkout.sessions.expire(session.id, undefined, on).catch(() => undefined)
      await admin.rpc("store_order_card_expired", { p_order: placed.order })
      return NextResponse.json({ ok: false, reason: "The card total didn't match the order. Nothing was charged; please try again." }, { status: 500 })
    }
    await admin.rpc("store_order_card_session", { p_order: placed.order, p_session: session.id })
    return NextResponse.json({ ...placed, url: session.url })
  } catch (err) {
    await admin.rpc("store_order_card_expired", { p_order: placed.order })
    return NextResponse.json({ ok: false, reason: `Card payment isn't available right now (${err instanceof Error ? err.message : "Stripe error"}). Nothing was charged.` }, { status: 502 })
  }
}
