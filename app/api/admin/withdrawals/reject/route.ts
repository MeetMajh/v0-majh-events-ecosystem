import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"

/** Finance rejects a withdrawal: the money goes back to the player's wallet (migration 122). */
export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response

  const { withdrawalId, reason } = await req.json().catch(() => ({}))
  if (!withdrawalId) return NextResponse.json({ error: "Withdrawal ID is required" }, { status: 400 })
  if (!reason || String(reason).trim().length < 5) {
    return NextResponse.json({ error: "Rejection reason is required (min 5 characters)" }, { status: 400 })
  }

  const { data, error } = await supabase.rpc("fail_wallet_withdrawal", { p_id: withdrawalId, p_reason: `Rejected: ${String(reason).trim()}` })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  const r = data as { refunded_cents?: number }
  return NextResponse.json({
    success: true,
    message: "Withdrawal rejected and funds returned to wallet",
    withdrawal_id: withdrawalId,
    refunded_amount: r?.refunded_cents ?? 0,
  })
}
