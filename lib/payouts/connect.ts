import "server-only"
import { getStripe } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/server"

/**
 * Stripe Connect Express onboarding for cash withdrawals (D-022).
 * The account is opened in the player's own country - a player in Brazil or Chile cannot complete
 * a US account. Outside the US the account only receives transfers from MAJH, so it is opened
 * under Stripe's "recipient" service agreement.
 *
 * Today Stripe refuses cross-border recipient accounts for platforms it has not approved, and
 * Connect cross-border payouts reach only the US, UK, EEA, Canada and Switzerland. So
 * /api/wallet/withdraw sends non-US players to finance instead of here (2026-12-09). The next
 * step is Stripe Global Payouts (TT, JM, GY, LC, BR, PE, EC from a US sender).
 */

const COUNTRY_NAMES: Record<string, string> = { "UNITED STATES": "US", USA: "US", "UNITED STATES OF AMERICA": "US" }

/** A two-letter country from the profile, else from the request's edge header, else US. */
export function payoutCountry(profileCountry: string | null | undefined, headerCountry: string | null | undefined): string {
  const p = (profileCountry ?? "").trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(p)) return p
  if (COUNTRY_NAMES[p]) return COUNTRY_NAMES[p]
  const h = (headerCountry ?? "").trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(h) && h !== "XX" && h !== "T1") return h
  return "US"
}

/** The two-letter country the request came from (Vercel or Cloudflare edge), or null. Logged, never used to block. */
export function requestCountry(req: Request): string | null {
  const c = (req.headers.get("x-vercel-ip-country") || req.headers.get("cf-ipcountry") || "").trim().toUpperCase()
  return /^[A-Z]{2}$/.test(c) && c !== "XX" && c !== "T1" ? c : null
}

/** An onboarding link for the player's Connect account, opening the account first if there is none. */
export async function connectOnboardingUrl(opts: {
  userId: string
  email: string | null | undefined
  accountId: string | null | undefined
  country: string
  returnPath?: string
}): Promise<string> {
  const stripe = getStripe()
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://www.majhevents.com"
  const back = opts.returnPath || "/dashboard/financials/withdraw"
  let accountId = opts.accountId || null

  if (!accountId) {
    const account = await stripe.accounts.create({
      type: "express",
      country: opts.country,
      email: opts.email || undefined,
      capabilities: { transfers: { requested: true } },
      ...(opts.country !== "US" ? { tos_acceptance: { service_agreement: "recipient" as const } } : {}),
      metadata: { supabase_user_id: opts.userId },
    })
    accountId = account.id
    const { error } = await createAdminClient()
      .from("profiles")
      .update({ stripe_connect_account_id: accountId, stripe_connect_status: "pending", updated_at: new Date().toISOString() })
      .eq("id", opts.userId)
    if (error) throw new Error(`Could not save the payout account: ${error.message}`)
  }

  const link = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: `${base}${back}?refresh=true`,
    return_url: `${base}${back}?connected=true`,
    type: "account_onboarding",
  })
  return link.url
}
