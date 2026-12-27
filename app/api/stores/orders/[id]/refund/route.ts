import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { refundAdapterFor } from "@/lib/payments/store-checkout"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/orders/<id>/refund { reason } (migrations 202, 225, 229). public.store_order_refund decides, with the caller's
  session, whether they may (store owners and managers, before the order is paid out). A wallet refund finishes there. A card
  refund goes to the adapter of the provider the order was charged on (lib/payments/store-checkout.ts: Square, or Stripe, whose
  held balance still pays refunds), once per order; a refusal puts the order back as it was, with the reason.
*/
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await request.json().catch(() => ({})) as { reason?: string }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  const { data, error } = await supabase.rpc("store_order_refund", { p_order: id, p_reason: body.reason ?? "" })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const r = data as { ok: boolean; reason?: string; method?: string; amount_cents?: number; route?: string }
  if (!r?.ok || r.method === "wallet") return NextResponse.json(r, { status: r?.ok ? 200 : 400 })
  const admin = createAdminClient()
  const adapter = refundAdapterFor(r.route ?? null)
  if (!adapter) {
    await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: `no refund route for ${r.route}` })
    return NextResponse.json({ ok: false, reason: "This order's payment can't be refunded online; refund it by hand." }, { status: 400 })
  }
  const done = await adapter.refund(id, r.amount_cents ?? 0, body.reason ?? "Store refund")
  if (!done.ok) {
    await admin.rpc("store_order_card_refund_failed", { p_order: id, p_error: done.reason })
    return NextResponse.json({ ok: false, reason: done.reason }, { status: 502 })
  }
  return NextResponse.json({ ok: true, method: "card", status: "refunded" })
}
