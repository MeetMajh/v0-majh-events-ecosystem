import { createClient } from "@/lib/supabase/server"

/*
  Stripe is walled off from prize contests (migration 213, founder decision 2026-12-23). Stripe's US list prohibits games of
  skill with a monetary or material prize and entry fees that promise a prize of value. While the switch
  `stripe_prize_contests` is off, nothing here may charge an entry fee, fund a prize pool or pay a prize through Stripe;
  the database refuses the matching wallet rows too. Entries are paid to the organiser outside Stripe and recorded with
  tournament_record_offline_payment.
*/
export const PRIZE_WALL_MESSAGE =
  "Online payment for tournament entry fees and prizes is switched off on MAJH. Pay the organiser directly; they record your entry."

export async function stripePrizeMoneyAllowed(): Promise<boolean> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("prize_money_via_stripe")
  return !error && data === true
}
