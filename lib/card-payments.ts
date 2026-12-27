import { createClient } from "@/lib/supabase/server"

/*
  Stripe closed MAJH's account on 2026-12-26 (migration 223). Every Stripe charge, Connect onboarding and Stripe payout path
  checks cardPaymentsAllowed() first; the switch is `stripe_payments` (off). Refunds of earlier card payments are not guarded:
  Stripe uses the held balance for refunds and disputes until 2027-04-22. Withdrawals are sent by MAJH finance.
  Browser pages read the same switch with rpc("card_payments_running").
*/
export const CARD_PAUSED_MESSAGE =
  "Card payments are paused on MAJH while we move to a new payment provider. Pay at the store or to the event's organiser for now; your points and any wallet balance still work."

export async function cardPaymentsAllowed(): Promise<boolean> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("card_payments_running")
  return !error && data === true
}
