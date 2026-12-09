import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { getStripe } from "@/lib/stripe"

/**
 * Finance approves a withdrawal that waited for review (migration 122): $600+ in one withdrawal,
 * or a bank / PayPal / Venmo / Cash App payout. Stripe Connect payouts are sent at once; other
 * methods are recorded as sent by finance (pass `reference`, e.g. the bank or PayPal reference).
 */
export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response

  const { withdrawalId, reference } = await req.json().catch(() => ({}))
  if (!withdrawalId) return NextResponse.json({ error: "Withdrawal ID is required" }, { status: 400 })

  const { data: approved, error } = await supabase.rpc("approve_wallet_withdrawal", { p_id: withdrawalId })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  const a = approved as { method: string; net_cents: number; stripe_account_id: string | null; user_id: string }

  const admin = createAdminClient()
  if (a.method !== "stripe_connect") {
    const ref = String(reference || `manual:${a.method}:${user.id}`)
    const { error: doneError } = await admin.rpc("complete_wallet_withdrawal", { p_id: withdrawalId, p_transfer_id: ref })
    if (doneError) return NextResponse.json({ success: false, error: doneError.message }, { status: 500 })
    return NextResponse.json({ success: true, message: `Recorded as sent by ${a.method}`, withdrawal_id: withdrawalId })
  }

  try {
    if (!a.stripe_account_id) throw new Error("the player has no payout account")
    const transfer = await getStripe().transfers.create(
      {
        amount: a.net_cents,
        currency: "usd",
        destination: a.stripe_account_id,
        description: "MAJH wallet withdrawal",
        metadata: { withdrawal_request_id: withdrawalId, user_id: a.user_id, type: "wallet_withdrawal", approved_by: user.id },
      },
      { idempotencyKey: `wallet-withdrawal-${withdrawalId}` },
    )
    await admin.rpc("complete_wallet_withdrawal", { p_id: withdrawalId, p_transfer_id: transfer.id })
    return NextResponse.json({ success: true, message: "Withdrawal approved and sent", withdrawal_id: withdrawalId, transfer: transfer.id })
  } catch (e) {
    const reason = e instanceof Error ? e.message : "transfer failed"
    await admin.rpc("fail_wallet_withdrawal", { p_id: withdrawalId, p_reason: `Stripe: ${reason}` })
    return NextResponse.json({ success: false, error: `Transfer failed (${reason}); the money is back in the player's wallet.` }, { status: 502 })
  }
}
