import { createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { getStripe } from "@/lib/stripe"
import { cancelPayoutIntent, fetchRelated, getPayoutIntent, recipientStatus } from "@/lib/payouts/global"

/**
 * Stripe Global Payouts events (API v2 "thin" events; migration 129).
 * Set up in Stripe: Developers > Event destinations > a v2 (thin) destination pointing here, with
 * these events, and its signing secret in STRIPE_GLOBAL_PAYOUTS_WEBHOOK_SECRET:
 *   v2.money_management.payout_intent.posted          -> withdrawal completed
 *   v2.money_management.payout_intent.requires_action -> a failed or returned payout: cancel it
 *                                                        and put the money back in the wallet
 *   v2.money_management.payout_intent.canceled        -> money back in the wallet
 *   v2.core.account_link.returned,
 *   v2.core.account[configuration.recipient].capability_status_updated -> recipient ready or not
 * Thin events carry only ids, so each handler retrieves the object. Every step is idempotent:
 * complete and fail do nothing to a withdrawal that is already completed or failed.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_GLOBAL_PAYOUTS_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: "not configured" }, { status: 503 })

  const raw = await request.text()
  const signature = request.headers.get("stripe-signature") ?? ""
  let event: { id: string; type: string; related_object?: { id: string; type: string; url: string } }
  try {
    event = getStripe().webhooks.constructEvent(raw, signature, secret) as unknown as typeof event
  } catch {
    return NextResponse.json({ error: "bad signature" }, { status: 400 })
  }

  const admin = createAdminClient()
  const related = event.related_object

  try {
    if (event.type.startsWith("v2.money_management.payout_intent.") && related?.id) {
      const pi = await getPayoutIntent(related.id)
      const { data: w } = await admin
        .from("withdrawal_requests")
        .select("id, status")
        .or(`stripe_payout_intent_id.eq.${related.id},id.eq.${pi?.metadata?.withdrawal_request_id ?? "00000000-0000-0000-0000-000000000000"}`)
        .limit(1)
        .maybeSingle()
      if (!w) {
        console.warn("[Global Payouts] event for an unknown payout:", event.type, related.id)
        return NextResponse.json({ received: true })
      }
      if (w.status === "completed" || w.status === "failed" || w.status === "cancelled") {
        return NextResponse.json({ received: true, duplicate: true })
      }

      if (event.type === "v2.money_management.payout_intent.posted" || pi?.status === "posted") {
        const { error } = await admin.rpc("complete_wallet_withdrawal", { p_id: w.id, p_transfer_id: related.id })
        if (error) throw error
      } else if (event.type === "v2.money_management.payout_intent.canceled" || pi?.status === "canceled") {
        const { error } = await admin.rpc("fail_wallet_withdrawal", { p_id: w.id, p_reason: "Stripe cancelled the payout" })
        if (error) throw error
      } else if (pi?.status === "requires_action" && pi?.next_action?.type === "handle_failure") {
        // Stripe does not retry. Cancel the payout so it can never be resent, then refund the wallet.
        const why = pi.next_action?.handle_failure?.failure_reason ?? "failed"
        try { await cancelPayoutIntent(related.id) } catch (e) { console.warn("[Global Payouts] cancel:", e) }
        const { error } = await admin.rpc("fail_wallet_withdrawal", { p_id: w.id, p_reason: `Payout ${why}` })
        if (error) throw error
      } else if (pi?.status === "requires_action") {
        console.warn("[Global Payouts] payout needs confirmation in the Stripe dashboard:", related.id)
      }
    } else if (related?.type === "v2.core.account" || event.type.startsWith("v2.core.account")) {
      // account_link.returned points at the link; the link names the account.
      const accountId = related?.type === "v2.core.account"
        ? related.id
        : related?.url ? ((await fetchRelated(related.url))?.account as string | undefined) ?? null : null
      if (accountId) {
        const status = await recipientStatus(accountId)
        await createAdminClient().from("profiles").update({ stripe_recipient_status: status }).eq("stripe_recipient_account_id", accountId)
      }
    }
  } catch (e) {
    console.error("[Global Payouts] event failed:", event.type, related?.id, e)
    return NextResponse.json({ error: "handler failed" }, { status: 500 }) // Stripe retries
  }
  return NextResponse.json({ received: true })
}
