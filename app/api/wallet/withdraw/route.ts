import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { getStripe } from "@/lib/stripe"
import { connectOnboardingUrl, payoutCountry, requestCountry } from "@/lib/payouts/connect"
import {
  createRecipient, globalPayoutsCountry, globalPayoutsEnabled, recipientFormUrl, recipientStatus, sendGlobalPayout,
} from "@/lib/payouts/global"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

/**
 * Cash withdrawal from the wallet (migration 122, D-022).
 *
 * The database does the money side in one transaction (public.request_wallet_withdrawal): it locks
 * the wallet, applies the $10 minimum and the fee, asks for a tax form only where one is due, debits
 * the wallet and records the withdrawal. This route only:
 *   1. sends the player through Stripe Connect onboarding the first time (in their own country),
 *   2. moves the money with a Stripe transfer (idempotent per withdrawal), and records it,
 *   3. if the transfer fails, returns the money to the wallet (fail_wallet_withdrawal).
 * Outside the US (no Connect for this platform there), the player is paid by Stripe Global Payouts
 * (migration 129, lib/payouts/global.ts): set up once on a Stripe-hosted form, then each withdrawal
 * is a PayoutIntent, completed or refunded by /api/stripe/global-payouts when Stripe reports back.
 * Countries Global Payouts does not cover go to finance.
 * $600+ in one withdrawal, and bank/PayPal/Venmo/Cash App payouts, wait for finance (pending).
 * The request country is logged with the withdrawal for the audit trail; it never blocks.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const amountCents = Math.round(Number(body.amountCents))
  const ipCountry = requestCountry(request)

  const { data: profile } = await supabase
    .from("my_profile")
    .select("stripe_connect_account_id, stripe_connect_payouts_enabled, country")
    .eq("id", user.id)
    .single()

  // Outside the US, Stripe will not open a Connect account for this platform (cross-border
  // recipient accounts need Stripe's approval; Connect cross-border payouts cover only the US,
  // UK, EEA, Canada and Switzerland). So a non-US player is paid by Stripe Global Payouts where it
  // reaches their country, and by finance (Wise, PayPal or wire) elsewhere. Founder decision,
  // 2026-12-09. A player who already has a working Connect account keeps it.
  const country = payoutCountry(profile?.country, ipCountry)
  // Migration 223: Stripe closed MAJH's account; every withdrawal goes to MAJH finance until a new provider is live.
  const stripeOn = await cardPaymentsAllowed()
  const connectReady = !!profile?.stripe_connect_account_id && !!profile?.stripe_connect_payouts_enabled
  const nonUs = country !== "US" && !connectReady
  const admin = createAdminClient()
  let recipientId: string | null = null

  if (stripeOn && nonUs && !body.payoutMethodId && globalPayoutsEnabled() && globalPayoutsCountry(country)) {
    const origin = new URL(request.url).origin
    const { data: rp } = await admin
      .from("profiles")
      .select("stripe_recipient_account_id, stripe_recipient_status, display_name, username")
      .eq("id", user.id)
      .single()
    try {
      recipientId = rp?.stripe_recipient_account_id ?? null
      if (!recipientId) {
        recipientId = await createRecipient({
          userId: user.id,
          email: user.email ?? "",
          name: rp?.display_name || rp?.username || user.email || "MAJH player",
          country,
        })
        await admin.from("profiles")
          .update({ stripe_recipient_account_id: recipientId, stripe_recipient_status: "onboarding" })
          .eq("id", user.id)
      }
      let status = rp?.stripe_recipient_status
      if (status !== "ready") {
        status = await recipientStatus(recipientId)
        await admin.from("profiles").update({ stripe_recipient_status: status }).eq("id", user.id)
      }
      if (status !== "ready") {
        const url = await recipientFormUrl(recipientId, origin, status === "restricted")
        return NextResponse.json(
          {
            needs: "global_payouts",
            url,
            message: "Add where you'd like to be paid (bank account or card) on Stripe's secure form, then withdraw.",
          },
          { status: 409 },
        )
      }
    } catch (e) {
      // Stripe could not set this player up (e.g. a capability not offered there): finance pays.
      console.error("[Withdraw] Global Payouts setup failed; finance will pay:", e)
      recipientId = null
    }
  }

  const useGlobalPayouts = !!recipientId
  const viaFinance = !stripeOn || (nonUs && !useGlobalPayouts)
  const useStripeConnect = stripeOn && !nonUs && body.useStripeConnect !== false && !body.payoutMethodId
  const method: string = useGlobalPayouts
    ? "global_payouts"
    : useStripeConnect ? "stripe_connect"
    : !stripeOn && ["stripe_connect", "global_payouts"].includes(String(body.method)) ? "bank" : String(body.method || "bank")

  // First cash-out: open (or finish) the player's payout account before touching the wallet.
  if (useStripeConnect && (!profile?.stripe_connect_account_id || !profile?.stripe_connect_payouts_enabled)) {
    try {
      const url = await connectOnboardingUrl({
        userId: user.id,
        email: user.email,
        accountId: profile?.stripe_connect_account_id,
        country,
      })
      return NextResponse.json(
        { needs: "connect", url, message: "Set up your payout account with Stripe (a few minutes), then withdraw." },
        { status: 409 },
      )
    } catch (e) {
      console.error("[Withdraw] Connect onboarding failed:", e)
      return NextResponse.json(
        { message: "We could not open a payout account for your country yet. Please contact support." },
        { status: 502 },
      )
    }
  }

  const { data: res, error } = await supabase.rpc("request_wallet_withdrawal", {
    p_amount_cents: amountCents,
    p_method: method,
    p_country: ipCountry,
  })
  if (error) {
    console.error("[Withdraw] request failed:", error)
    return NextResponse.json({ message: "Withdrawal failed. Please try again." }, { status: 500 })
  }
  const r = res as {
    ok: boolean; message?: string; needs?: "w9" | "w8ben"; id?: string; status?: string
    fee_cents?: number; net_cents?: number; stripe_account_id?: string | null; review_reason?: string | null
  }
  if (!r.ok) {
    if (r.needs) {
      return NextResponse.json(
        { needs: r.needs, url: "/dashboard/settings/verification", message: r.message },
        { status: 409 },
      )
    }
    return NextResponse.json({ message: r.message || "Withdrawal failed" }, { status: 400 })
  }

  if (r.status === "pending") {
    return NextResponse.json({
      success: true,
      status: "pending",
      message: viaFinance
        ? "Withdrawal requested. Our finance team will send it to you and contact you for your payout details if we don't have them yet."
        : `Withdrawal requested. It is sent once finance confirms it (${r.review_reason ?? "review"}).`,
    })
  }

  // processing, Global Payouts: create the payout; Stripe reports back when it posts or fails.
  if (useGlobalPayouts) {
    try {
      const pi = await sendGlobalPayout({ withdrawalId: r.id!, recipientAccountId: recipientId!, amountCents: r.net_cents! })
      const { error: sentError } = await admin.rpc("mark_wallet_withdrawal_sent", { p_id: r.id, p_payout_intent_id: pi.id })
      if (sentError) console.error("[Withdraw] payout created but not recorded:", r.id, pi.id, sentError)
      const fee = r.fee_cents ? ` A $${(r.fee_cents / 100).toFixed(2)} processing fee applied.` : ""
      return NextResponse.json({
        success: true,
        status: "processing",
        message: `$${(r.net_cents! / 100).toFixed(2)} is on its way to you. International payouts usually arrive in 1-5 business days.${fee}`,
      })
    } catch (e) {
      const reason = e instanceof Error ? e.message : "payout failed"
      console.error("[Withdraw] Global Payout failed:", r.id, reason)
      const { error: failError } = await admin.rpc("fail_wallet_withdrawal", { p_id: r.id, p_reason: `Stripe Global Payouts: ${reason}` })
      if (failError) console.error("[Withdraw] refund not recorded:", r.id, failError)
      return NextResponse.json(
        { message: "The payout could not be sent; the money is back in your wallet. Please try again later." },
        { status: 502 },
      )
    }
  }

  // processing, Stripe Connect: move the money now.
  const destination = r.stripe_account_id || profile?.stripe_connect_account_id
  try {
    if (!destination) throw new Error("no payout account on file")
    const transfer = await getStripe().transfers.create(
      {
        amount: r.net_cents!,
        currency: "usd",
        destination,
        description: "MAJH wallet withdrawal",
        metadata: { withdrawal_request_id: r.id!, user_id: user.id, type: "wallet_withdrawal" },
      },
      { idempotencyKey: `wallet-withdrawal-${r.id}` },
    )
    const { error: doneError } = await admin.rpc("complete_wallet_withdrawal", { p_id: r.id, p_transfer_id: transfer.id })
    if (doneError) console.error("[Withdraw] transfer sent but not recorded:", r.id, transfer.id, doneError)
    const fee = r.fee_cents ? ` A $${(r.fee_cents / 100).toFixed(2)} processing fee applied.` : ""
    return NextResponse.json({
      success: true,
      status: "completed",
      message: `$${(r.net_cents! / 100).toFixed(2)} is on its way to your payout account.${fee}`,
    })
  } catch (e) {
    const reason = e instanceof Error ? e.message : "transfer failed"
    console.error("[Withdraw] Stripe transfer failed:", r.id, reason)
    const { error: failError } = await admin.rpc("fail_wallet_withdrawal", { p_id: r.id, p_reason: `Stripe: ${reason}` })
    if (failError) console.error("[Withdraw] refund not recorded:", r.id, failError)
    return NextResponse.json(
      { message: "The transfer could not be sent; the money is back in your wallet. Please try again later." },
      { status: 502 },
    )
  }
}
