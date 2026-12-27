import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { getStripe } from "@/lib/stripe"
import { sendGlobalPayout } from "@/lib/payouts/global"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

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
  // Migration 223: Stripe closed MAJH's account. Finance pays the player outside Stripe (bank, PayPal...) and records the reference.
  const stripeOn = await cardPaymentsAllowed()
  if (!stripeOn && !String(reference ?? "").trim()) {
    return NextResponse.json({ error: `${CARD_PAUSED_MESSAGE} Pay the player yourself (bank transfer, PayPal, Wise...) and enter that payment's reference to record it.` }, { status: 409 })
  }

  const { data: approved, error } = await supabase.rpc("approve_wallet_withdrawal", { p_id: withdrawalId })
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  const a = approved as { method: string; net_cents: number; stripe_account_id: string | null; user_id: string }

  const admin = createAdminClient()
  if (stripeOn && a.method === "global_payouts") {
    // Reviewed ($600+): send it by Global Payouts now; the event route completes or refunds it.
    const { data: p } = await createAdminClient().from("profiles").select("stripe_recipient_account_id").eq("id", a.user_id).single()
    try {
      if (!p?.stripe_recipient_account_id) throw new Error("the player has no Global Payouts recipient")
      const pi = await sendGlobalPayout({ withdrawalId, recipientAccountId: p.stripe_recipient_account_id, amountCents: a.net_cents })
      const { error: sentError } = await admin.rpc("mark_wallet_withdrawal_sent", { p_id: withdrawalId, p_payout_intent_id: pi.id })
      if (sentError) console.error("[Approve] payout created but not recorded:", withdrawalId, pi.id, sentError)
      return NextResponse.json({ success: true, message: "Sent by Stripe Global Payouts", payout_intent: pi.id, withdrawal_id: withdrawalId })
    } catch (e) {
      const reason = e instanceof Error ? e.message : "payout failed"
      await admin.rpc("fail_wallet_withdrawal", { p_id: withdrawalId, p_reason: `Stripe Global Payouts: ${reason}` })
      return NextResponse.json({ success: false, error: `Payout failed and the wallet was refunded: ${reason}` }, { status: 502 })
    }
  }
  if (!stripeOn || a.method !== "stripe_connect") {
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
