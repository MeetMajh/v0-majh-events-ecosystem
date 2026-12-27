import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { refundSquarePayment } from "@/lib/square"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/orders/<id>/refund { reason } (migration 202). public.store_order_refund decides, with the caller's
  session, whether they may (store owners and managers, before the order is paid out). A wallet refund finishes there.
  A card refund is sent to Stripe once (idempotency key per order) and recorded with store_order_card_refunded, which
  reverses the books and puts the stock back; a refusal from Stripe puts the order back as it was, with the reason.
  Orders paid into a store's own Stripe account are refunded there (migration 220).
*/
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await request.json().catch(() => ({})) as { reason?: string }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  const { data, error } = await supabase.rpc("store_order_refund", { p_order: id, p_reason: body.reason ?? "" })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const r = data as { ok: boolean; reason?: string; method?: string; payment_intent?: string; amount_cents?: number; route?: string; stripe_account?: string | null }
  if (!r?.ok || r.method === "wallet") return NextResponse.json(r, { status: r?.ok ? 200 : 400 })
  const admin = createAdminClient()
  if (r.route === "square") {
    // MAJH's own Square account (migration 225): refunded once per order through Square.
    const { data: o } = await admin.from("store_orders").select("square_payment_id").eq("id", id).maybeSingle()
    if (!o?.square_payment_id) {
      await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: "no Square payment on record" })
      return NextResponse.json({ ok: false, reason: "No Square payment is recorded for this order." }, { status: 400 })
    }
    try {
      const refund = await refundSquarePayment(id, o.square_payment_id, r.amount_cents ?? 0, body.reason ?? "Store refund")
      await admin.rpc("store_order_square_refunded", { p_order: id, p_refund: refund.id })
      return NextResponse.json({ ok: true, method: "card", status: "refunded" })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Square error"
      await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: msg })
      return NextResponse.json({ ok: false, reason: `Square refused the refund: ${msg}` }, { status: 502 })
    }
  }
  if (!r.payment_intent) {
    await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: "no Stripe payment on record" })
    return NextResponse.json({ ok: false, reason: "No Stripe payment is recorded for this order." }, { status: 400 })
  }
  try {
    // A direct charge (migration 220) is refunded on the store's own account, and MAJH's fee goes back with it.
    const direct = r.route === "direct" && r.stripe_account
    const refund = await stripe.refunds.create({
      payment_intent: r.payment_intent, amount: r.amount_cents, metadata: { type: "store_order", order_id: id },
      ...(direct ? { refund_application_fee: true } : {}),
    }, { idempotencyKey: `store_refund_${id}`, ...(direct ? { stripeAccount: r.stripe_account! } : {}) })
    await admin.rpc("store_order_card_refunded", { p_order: id, p_refund: refund.id })
    return NextResponse.json({ ok: true, method: "card", status: "refunded" })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Stripe error"
    await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: msg })
    return NextResponse.json({ ok: false, reason: `Stripe refused the refund: ${msg}` }, { status: 502 })
  }
}
