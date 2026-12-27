import "server-only"
import type Stripe from "stripe"
import { getStripe } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/server"

/*
  Store payments (migration 220). A business connects its own Stripe account (Standard: its own dashboard, refunds,
  disputes and payouts). Card orders at its stores are then direct charges on that account with MAJH's fee as Stripe's
  application fee; public.store_order_card_target decides the route per order. MAJH's own stores and businesses without an
  active account stay on MAJH's account (migration 202). Nothing here decides money: the database functions do.
*/

export type StoreOrderRoute = { ok: boolean; route: "platform" | "direct"; account: string | null; fee_cents: number }

/** Stripe's view of a connected account, saved with business_payment_account_status. */
export async function syncStoreAccount(accountId: string): Promise<Stripe.Account> {
  const account = await getStripe().accounts.retrieve(accountId)
  const { error } = await createAdminClient().rpc("business_payment_account_status", {
    p_account: account.id,
    p_charges: account.charges_enabled ?? false,
    p_payouts: account.payouts_enabled ?? false,
    p_details: account.details_submitted ?? false,
    p_requirements: account.requirements
      ? { currently_due: account.requirements.currently_due ?? [], past_due: account.requirements.past_due ?? [], disabled_reason: account.requirements.disabled_reason ?? null }
      : null,
    p_disabled_reason: account.requirements?.disabled_reason ?? null,
  })
  if (error) throw new Error(`Could not save the account status: ${error.message}`)
  return account
}

/**
 * Confirm a store order's Checkout session with Stripe and mark it paid. Used by both webhooks and by the page the buyer
 * returns to, so an order is never stuck waiting for a webhook. Idempotent: a paid order answers duplicate.
 */
export async function confirmStoreOrderSession(orderId: string, sessionId: string, account: string | null) {
  const stripe = getStripe()
  const session = await stripe.checkout.sessions.retrieve(sessionId, undefined, account ? { stripeAccount: account } : undefined)
  if (session.metadata?.type !== "store_order" || session.metadata.order_id !== orderId) return { ok: false, reason: "session_mismatch" }
  if (session.payment_status !== "paid") return { ok: false, reason: "not_paid", status: session.payment_status }
  const args = {
    p_order: orderId,
    p_session: session.id,
    p_payment_intent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
    p_amount_cents: session.amount_total ?? null,
    p_live: session.livemode,
  }
  const admin = createAdminClient()
  const { data, error } = account
    ? await admin.rpc("store_order_card_paid_connected", { ...args, p_account: account })
    : await admin.rpc("store_order_card_paid", args)
  if (error) return { ok: false, reason: error.message }
  return data as { ok: boolean; reason?: string; number?: string; duplicate?: boolean }
}
