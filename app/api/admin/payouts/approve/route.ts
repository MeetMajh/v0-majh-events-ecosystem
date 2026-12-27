import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { getStripe } from "@/lib/stripe"
import { PRIZE_WALL_MESSAGE, stripePrizeMoneyAllowed } from "@/lib/prize-wall"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

export async function POST(request: Request) {
  try {
    const stripe = getStripe()
    const supabase = await createClient()
    const supabaseAdmin = createAdminClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Tier: "owner". Moves money, so account authority only.
    const guard = await requireStaffRoute("owner")
    if (!guard.ok) return guard.response
    // Migration 213: prize payouts never go through Stripe while the switch is off.
    if (!(await stripePrizeMoneyAllowed())) return NextResponse.json({ error: PRIZE_WALL_MESSAGE }, { status: 409 })
    if (!(await cardPaymentsAllowed())) return NextResponse.json({ error: CARD_PAUSED_MESSAGE }, { status: 409 })
    const { payoutId } = await request.json()

    if (!payoutId) {
      return NextResponse.json({ error: "Payout ID required" }, { status: 400 })
    }

    // Get payout details
    const { data: payout, error: payoutError } = await supabaseAdmin
      .from("player_payouts")
      .select(`
        *,
        profiles!player_payouts_user_id_fkey (
          stripe_connect_account_id,
          kyc_verified
        )
      `)
      .eq("id", payoutId)
      .single()

    if (payoutError || !payout) {
      return NextResponse.json({ error: "Payout not found" }, { status: 404 })
    }

    if (payout.status !== "pending") {
      return NextResponse.json({ error: "Payout already processed" }, { status: 400 })
    }

    // Verify user has Stripe Connect and KYC
    const profile = payout.profiles
    if (!profile?.stripe_connect_account_id) {
      return NextResponse.json({ error: "User has not set up Stripe Connect" }, { status: 400 })
    }

    if (!profile?.kyc_verified) {
      return NextResponse.json({ error: "User has not completed KYC verification" }, { status: 400 })
    }

    // Update payout status to processing
    await supabaseAdmin
      .from("player_payouts")
      .update({
        status: "processing",
        approved_by: user.id,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", payoutId)

    // Create Stripe Transfer
    try {
      const transfer = await stripe.transfers.create({
        amount: payout.net_amount_cents,
        currency: "usd",
        destination: profile.stripe_connect_account_id,
        metadata: {
          type: "player_prize",
          payout_id: payoutId,
          tournament_id: payout.tournament_id,
          user_id: payout.user_id,
          placement: payout.placement.toString(),
        },
      }, {
        // One transfer per payout, however often this runs (T-107).
        idempotencyKey: `player-payout-${payoutId}`,
      })

      // Update payout with transfer ID
      await supabaseAdmin
        .from("player_payouts")
        .update({
          stripe_transfer_id: transfer.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", payoutId)

      // Record transaction
      await supabaseAdmin.from("financial_transactions").insert({
        user_id: payout.user_id,
        tournament_id: payout.tournament_id,
        type: "payout",
        amount_cents: payout.net_amount_cents,
        status: "processing",
        description: `Prize payout for placement #${payout.placement}`,
        stripe_transfer_id: transfer.id,
      })

      return NextResponse.json({ 
        success: true, 
        transferId: transfer.id,
        message: "Payout approved and processing" 
      })
    } catch (stripeError) {
      // Revert status on Stripe failure
      await supabaseAdmin
        .from("player_payouts")
        .update({
          status: "failed",
          failure_reason: stripeError instanceof Error ? stripeError.message : "Stripe transfer failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", payoutId)

      console.error("[Admin Payouts] Stripe error:", stripeError)
      return NextResponse.json({ 
        error: "Failed to process Stripe transfer" 
      }, { status: 500 })
    }
  } catch (error) {
    console.error("[Admin Payouts] Unexpected error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
