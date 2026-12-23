import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/orders/<id>/cancel (migration 202): the buyer or store staff cancel an unpaid card order. The database
  decides (store_order_cancel); its Stripe page is then closed so it can't be paid afterwards. A payment that still slips
  through is accepted by the webhook (money taken is never ignored) and shows as a paid order.
*/
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  const { data, error } = await supabase.rpc("store_order_cancel", { p_order: id })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const r = data as { ok: boolean; reason?: string; stripe_session?: string | null }
  if (r?.ok && r.stripe_session) await stripe.checkout.sessions.expire(r.stripe_session).catch(() => undefined)
  return NextResponse.json(r, { status: r?.ok ? 200 : 400 })
}
