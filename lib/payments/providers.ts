import "server-only"
import { createClient } from "@/lib/supabase/server"

/*
  The payment provider layer (migration 229). Which provider handles a kind of payment is rows: core.payment_providers,
  core.payment_purposes, core.payment_routes. public.payment_provider_for(purpose, core business) is the one answer; a provider runs
  only while its row is live and its switch runs. Code never picks a provider by itself: it asks here, then hands the work to that
  provider's adapter (lib/payments/store-checkout.ts for store orders). A new provider = its rows + its switch + an adapter.
*/
export type PaymentPurpose = "store_checkout" | "ticket_sale" | "entry_fee" | "wallet_topup" | "subscription" | "prize_payout" | "organiser_payout" | "withdrawal"
export type ProviderChoice = { ok: boolean; provider: string | null; label?: string; holds_money?: string; reason?: string }

export async function paymentProviderFor(purpose: PaymentPurpose, business: string | null = null): Promise<ProviderChoice> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("payment_provider_for", { p_purpose: purpose, p_business: business })
  if (error) return { ok: false, provider: null, reason: error.message }
  return data as ProviderChoice
}
