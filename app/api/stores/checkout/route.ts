import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/checkout { store, items: [{product, qty}], method: "wallet" | "card" } (migration 202)
  The order is priced and recorded by public.store_order_place with the buyer's own session (tax from the store's tax place,
  stock reserved). Wallet orders are paid and booked inside that one call. Card orders get a Stripe Checkout page whose
  amount is the order's total; the webhook (metadata type "store_order") marks it paid only if Stripe's amount matches.
*/
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { store?: string; items?: Array<{ product: string; qty: number }>; method?: string } | null
  if (!body?.store || !Array.isArray(body.items) || !["wallet", "card"].includes(body.method ?? "")) {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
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

  // card: a Stripe Checkout page for exactly this order
  const admin = createAdminClient()
  try {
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
      payment_intent_data: { description: `${placed.store_name}: order ${placed.number}`, metadata: { type: "store_order", order_id: placed.order! } },
      metadata: { type: "store_order", order_id: placed.order!, store_id: body.store, user_id: user.id },
      success_url: `${origin}/dashboard/my-store?paid=${encodeURIComponent(placed.number!)}`,
      cancel_url: `${origin}/stores/${placed.slug}?unpaid=${encodeURIComponent(placed.number!)}`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    }, { idempotencyKey: `store_order_${placed.order}` })
    if (session.amount_total !== placed.total_cents) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined)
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
