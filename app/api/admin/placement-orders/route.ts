import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { refundSponsorshipPayment } from "@/lib/square"

export const dynamic = "force-dynamic"

/*
  POST /api/admin/placement-orders {action: "refund", order, reason, reference?} (migration 245, platform admins). The database decides:
  placement_order_refund refuses once any share has reached a streamer's wallet. A bank, check or cash payment closes there with the
  reference of the money finance sent back; a Square payment is refunded through Square once (spr_<order>) and then closed.
*/
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 })
  const b = (await request.json().catch(() => ({}))) as { action?: string; order?: string; reason?: string; reference?: string }
  if (b.action !== "refund" || !/^[0-9a-f-]{36}$/.test(String(b.order ?? ""))) return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 })
  const { data, error } = await supabase.rpc("placement_order_refund", { p_order: b.order, p_reason: b.reason ?? "", p_reference: b.reference ?? null })
  if (error) return NextResponse.json({ ok: false, error: "The server didn't accept that." }, { status: 500 })
  const r = data as { ok: boolean; reason?: string; square?: boolean; payment?: string; amount_cents?: number }
  if (!r.ok) return NextResponse.json({ ok: false, reason: r.reason })
  if (!r.square) return NextResponse.json({ ok: true })
  if (!r.payment || !r.amount_cents) return NextResponse.json({ ok: false, error: "This order has no Square payment to refund. Refund it by hand and record the reference." })
  try {
    const closed = await refundSponsorshipPayment(String(b.order), r.payment, r.amount_cents, String(b.reason ?? "Refund"))
    return NextResponse.json({ ok: closed.ok, reason: closed.reason })
  } catch (err) {
    console.error("[admin placement-orders] refund", err)
    return NextResponse.json({ ok: false, error: "Square didn't take the refund. The order is marked refunding; try again." }, { status: 502 })
  }
}
