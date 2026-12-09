"use server"

import { createClient, createAdminClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { revalidatePath } from "next/cache"
import { payoutCountry } from "@/lib/payouts/connect"
import { requireStaffAction } from "@/lib/auth/require-staff"
import { getUserPermissions } from "@/lib/authorization"

// Soft check — returns true if user is manager+. Does NOT redirect.
async function isManagerOrAbove(): Promise<boolean> {
  const permissions = await getUserPermissions()
  if (!permissions) return false
  if (permissions.isPlatformLevel) return true
  const role = permissions.unifiedRole ?? ""
  return [
    "owner", "manager",
    "TENANT_OWNER", "TENANT_SUPER_ADMIN", "TENANT_ADMIN", "TENANT_MANAGER",
  ].includes(role)
}

// ═══════════════════════════════════════════════════════════════════════════════
// Stripe Connect Onboarding
// ═══════════════════════════════════════════════════════════════════════════════

export async function createStripeConnectAccount() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Must be signed in" }

  const { data: profile } = await supabase
    .from("my_profile")
    .select("stripe_connect_account_id, stripe_connect_status")
    .eq("id", user.id)
    .single()

  if (profile?.stripe_connect_account_id) {
    const accountLink = await stripe.accountLinks.create({
      account: profile.stripe_connect_account_id,
      refresh_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard/financials/payout-methods?refresh=true`,
      return_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard/financials/payout-methods?connected=true`,
      type: "account_onboarding",
    })

    return { success: true, url: accountLink.url }
  }

  // The player's own country: a US account cannot be completed from Brazil or Chile (D-022).
  const { data: prof } = await supabase.from("my_profile").select("country").eq("id", user.id).single()
  const country = payoutCountry(prof?.country, null)
  const account = await stripe.accounts.create({
    type: "express",
    country,
    ...(country !== "US" ? { tos_acceptance: { service_agreement: "recipient" as const } } : {}),
    email: user.email,
    capabilities: {
      transfers: { requested: true },
    },
    metadata: {
      supabase_user_id: user.id,
    },
  })

  await createAdminClient()
    .from("profiles")
    .update({
      stripe_connect_account_id: account.id,
      stripe_connect_status: "pending",
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id)

  const accountLink = await stripe.accountLinks.create({
    account: account.id,
    refresh_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard/financials/payout-methods?refresh=true`,
    return_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard/financials/payout-methods?connected=true`,
    type: "account_onboarding",
  })

  return { success: true, url: accountLink.url }
}

export async function getStripeConnectStatus() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from("my_profile")
    .select("stripe_connect_account_id, stripe_connect_status, stripe_connect_payouts_enabled")
    .eq("id", user.id)
    .single()

  if (!profile?.stripe_connect_account_id) {
    return { status: "not_started", payoutsEnabled: false }
  }

  try {
    const account = await stripe.accounts.retrieve(profile.stripe_connect_account_id)

    const status = account.details_submitted
      ? "complete"
      : account.requirements?.currently_due?.length
        ? "incomplete"
        : "pending"

    if (status !== profile.stripe_connect_status || account.payouts_enabled !== profile.stripe_connect_payouts_enabled) {
      await createAdminClient()
        .from("profiles")
        .update({
          stripe_connect_status: status,
          stripe_connect_payouts_enabled: account.payouts_enabled,
          updated_at: new Date().toISOString(),
        })
        .eq("id", user.id)
    }

    return {
      status,
      payoutsEnabled: account.payouts_enabled,
      detailsSubmitted: account.details_submitted,
      requirements: account.requirements?.currently_due || [],
    }
  } catch (error) {
    console.error("Failed to fetch Stripe Connect status:", error)
    return {
      status: profile.stripe_connect_status,
      payoutsEnabled: profile.stripe_connect_payouts_enabled,
    }
  }
}

export async function createStripeConnectLoginLink() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Must be signed in" }

  const { data: profile } = await supabase
    .from("my_profile")
    .select("stripe_connect_account_id")
    .eq("id", user.id)
    .single()

  if (!profile?.stripe_connect_account_id) {
    return { error: "No Stripe Connect account" }
  }

  const loginLink = await stripe.accounts.createLoginLink(profile.stripe_connect_account_id)
  return { success: true, url: loginLink.url }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Prize Payout Execution
// ═══════════════════════════════════════════════════════════════════════════════

export async function executeStripePayout(payoutId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Must be signed in" }

  const { data: payout } = await supabase
    .from("player_payouts")
    .select(`
      *,
      tournament:tournaments(name)
    `)
    .eq("id", payoutId)
    .single()

  if (!payout) return { error: "Payout not found" }

  // Either the payout's owner or a manager+ can trigger this
  if (payout.user_id !== user.id) {
    const isStaff = await isManagerOrAbove()
    if (!isStaff) {
      return { error: "Not authorized" }
    }
  }

  if (!["pending", "awaiting_details"].includes(payout.status)) {
    return { error: `Payout is ${payout.status}, cannot process` }
  }

  switch (payout.payout_method) {
    case "platform_balance":
      return await processPlatformBalancePayout(payout)

    case "stripe_connect":
      return await processStripeConnectPayout(payout)

    case "bank":
    case "paypal":
    case "venmo":
    case "cashapp":
      await supabase
        .from("player_payouts")
        .update({
          status: "processing",
          processed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", payoutId)

      return { success: true, message: "Payout marked for manual processing" }

    default:
      return { error: `Unknown payout method: ${payout.payout_method}` }
  }
}

async function processPlatformBalancePayout(payout: {
  id: string
  user_id: string
  tournament_id: string
  net_amount_cents: number
  placement: number
}) {
  const supabase = await createClient()

  const { error } = await supabase.rpc("add_to_wallet", {
    p_user_id: payout.user_id,
    p_amount_cents: payout.net_amount_cents,
    p_transaction_type: "prize_win",
    p_tournament_id: payout.tournament_id,
    p_description: `Tournament prize - Placement #${payout.placement}`,
  })

  if (error) {
    console.error("Failed to add to wallet:", error)
    return { error: "Failed to credit wallet" }
  }

  await supabase
    .from("player_payouts")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", payout.id)

  await supabase.from("financial_alerts").insert({
    user_id: payout.user_id,
    tournament_id: payout.tournament_id,
    alert_type: "payout_sent",
    severity: "info",
    title: "Prize Added to Wallet",
    message: `Your prize of $${(payout.net_amount_cents / 100).toFixed(2)} has been added to your wallet.`,
    action_url: "/dashboard/financials",
  })

  revalidatePath("/dashboard/financials")
  return { success: true, message: "Prize added to wallet" }
}

async function processStripeConnectPayout(payout: {
  id: string
  user_id: string
  tournament_id: string
  net_amount_cents: number
  placement: number
  tournament?: { name: string }
}) {
  const supabase = await createClient()

  // The SERVICE acting: reading the PAYEE's Stripe Connect account to send
  // their prize. executeStripePayout already checked that the caller is
  // either the payout's owner or a manager+. This read worked only because
  // profiles_public_read USING (true) let any signed-in account read any
  // row - which is the thing being removed.
  const { data: profile } = await createAdminClient()
    .from("profiles")
    .select("stripe_connect_account_id, stripe_connect_payouts_enabled")
    .eq("id", payout.user_id)
    .single()

  if (!profile?.stripe_connect_account_id) {
    return { error: "No Stripe Connect account. Please set up direct deposit first." }
  }

  if (!profile.stripe_connect_payouts_enabled) {
    return { error: "Stripe Connect account not ready for payouts. Please complete onboarding." }
  }

  try {
    const transfer = await stripe.transfers.create({
      amount: payout.net_amount_cents,
      currency: "usd",
      destination: profile.stripe_connect_account_id,
      metadata: {
        type: "player_prize",
        payout_id: payout.id,
        tournament_id: payout.tournament_id,
        user_id: payout.user_id,
        placement: payout.placement.toString(),
      },
      description: `Prize payout - ${payout.tournament?.name || "Tournament"} - Placement #${payout.placement}`,
    })

    await supabase
      .from("player_payouts")
      .update({
        status: "processing",
        stripe_transfer_id: transfer.id,
        processed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", payout.id)

    revalidatePath("/dashboard/financials")
    return {
      success: true,
      message: "Transfer initiated. Funds will arrive in 2-3 business days.",
      transferId: transfer.id,
    }
  } catch (error) {
    console.error("Stripe transfer failed:", error)

    await supabase
      .from("player_payouts")
      .update({
        status: "failed",
        failure_reason: error instanceof Error ? error.message : "Transfer failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", payout.id)

    await supabase.from("financial_alerts").insert({
      user_id: payout.user_id,
      tournament_id: payout.tournament_id,
      alert_type: "payout_failed",
      severity: "error",
      title: "Payout Failed",
      message: "Your payout could not be processed. Please check your payment details and try again.",
      action_url: "/dashboard/financials/payout-methods",
    })

    return { error: "Transfer failed. Please try again or contact support." }
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Bulk Payout Processing
// ═══════════════════════════════════════════════════════════════════════════════

export async function processAllTournamentPayouts(tournamentId: string) {
  const { supabase, userId } = await requireStaffAction("manager")

  const { data: payouts } = await supabase
    .from("player_payouts")
    .select("id, user_id, payout_method")
    .eq("tournament_id", tournamentId)
    .eq("status", "pending")

  if (!payouts?.length) {
    return { error: "No pending payouts found" }
  }

  const results = {
    processed: 0,
    failed: 0,
    errors: [] as string[],
  }

  for (const payout of payouts) {
    const result = await executeStripePayout(payout.id)
    if ("success" in result && result.success) {
      results.processed++
    } else {
      results.failed++
      results.errors.push(`Payout ${payout.id}: ${"error" in result ? result.error : "failed"}`)
    }
  }

  const { data: remainingPayouts } = await supabase
    .from("player_payouts")
    .select("id")
    .eq("tournament_id", tournamentId)
    .in("status", ["pending", "awaiting_details", "processing"])

  if (!remainingPayouts?.length) {
    await supabase.rpc("release_escrow", {
      p_escrow_id: tournamentId,
      p_admin_id: userId,
    })
  }

  revalidatePath("/dashboard/admin/financials")
  return {
    success: true,
    ...results,
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Player Payout Selection
// ═══════════════════════════════════════════════════════════════════════════════

export async function selectPayoutMethod(
  payoutId: string,
  method: "platform_balance" | "stripe_connect" | "bank" | "paypal" | "venmo" | "cashapp",
  payoutMethodId?: string
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Must be signed in" }

  const { data: payout } = await supabase
    .from("player_payouts")
    .select("*")
    .eq("id", payoutId)
    .single()

  if (!payout) return { error: "Payout not found" }
  if (payout.user_id !== user.id) return { error: "Not your payout" }
  if (!["pending", "awaiting_details"].includes(payout.status)) {
    return { error: "Payout already processed" }
  }

  let destination: string | undefined
  if (payoutMethodId && ["bank", "paypal", "venmo", "cashapp"].includes(method)) {
    const { data: payoutMethod } = await supabase
      .from("payout_methods")
      .select("*")
      .eq("id", payoutMethodId)
      .eq("user_id", user.id)
      .single()

    if (payoutMethod) {
      destination = payoutMethod.account_email || payoutMethod.account_handle || `****${payoutMethod.bank_last_four}`
    }
  }

  if (method === "stripe_connect") {
    const { data: profile } = await supabase
      .from("my_profile")
      .select("stripe_connect_account_id, stripe_connect_payouts_enabled")
      .eq("id", user.id)
      .single()

    if (!profile?.stripe_connect_account_id || !profile.stripe_connect_payouts_enabled) {
      return { error: "Please complete Stripe Connect setup first" }
    }
  }

  const { error } = await supabase
    .from("player_payouts")
    .update({
      payout_method: method,
      payout_destination: destination,
      status: "pending",
      requested_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", payoutId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/financials")
  return { success: true }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Wallet Withdrawal
// ═══════════════════════════════════════════════════════════════════════════════

export async function initiateWalletWithdrawal(
  amountCents: number,
  method: "stripe_connect" | "bank" | "paypal" | "venmo" | "cashapp",
  payoutMethodId?: string
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Must be signed in" }

  if (amountCents < 1000) {
    return { error: "Minimum withdrawal is $10.00" }
  }

  const { data: wallet } = await supabase
    .from("user_wallets")
    .select("balance_cents")
    .eq("user_id", user.id)
    .single()

  if (!wallet || wallet.balance_cents < amountCents) {
    return { error: "Insufficient balance" }
  }

  let destination: string | undefined
  if (payoutMethodId) {
    const { data: payoutMethod } = await supabase
      .from("payout_methods")
      .select("*")
      .eq("id", payoutMethodId)
      .eq("user_id", user.id)
      .single()

    if (payoutMethod) {
      destination = payoutMethod.account_email || payoutMethod.account_handle || `****${payoutMethod.bank_last_four}`
    }
  }

  if (method === "stripe_connect") {
    const { data: profile } = await supabase
      .from("my_profile")
      .select("stripe_connect_account_id, stripe_connect_payouts_enabled")
      .eq("id", user.id)
      .single()

    if (!profile?.stripe_connect_account_id || !profile.stripe_connect_payouts_enabled) {
      return { error: "Please complete Stripe Connect setup first" }
    }

    try {
      const { error: walletError } = await supabase.rpc("add_to_wallet", {
        p_user_id: user.id,
        p_amount_cents: -amountCents,
        p_transaction_type: "withdrawal",
        p_description: `Withdrawal to Stripe Connect`,
      })

      if (walletError) {
        return { error: "Failed to deduct from wallet" }
      }

      const transfer = await stripe.transfers.create({
        amount: amountCents,
        currency: "usd",
        destination: profile.stripe_connect_account_id,
        metadata: {
          type: "wallet_withdrawal",
          user_id: user.id,
        },
        description: "Wallet withdrawal",
      })

      await supabase.from("organizer_payouts").insert({
        organizer_id: user.id,
        amount_cents: amountCents,
        platform_fee_cents: 0,
        net_amount_cents: amountCents,
        payout_type: "manual",
        payout_method: "stripe_connect",
        status: "processing",
        stripe_transfer_id: transfer.id,
      })

      revalidatePath("/dashboard/financials")
      return {
        success: true,
        message: "Withdrawal initiated. Funds will arrive in 2-3 business days.",
      }
    } catch (error) {
      await supabase.rpc("add_to_wallet", {
        p_user_id: user.id,
        p_amount_cents: amountCents,
        p_transaction_type: "payout_reversal",
        p_description: "Withdrawal failed - funds returned",
      })

      console.error("Withdrawal failed:", error)
      return { error: "Withdrawal failed. Please try again." }
    }
  }

  const { data: payoutId, error } = await supabase.rpc("withdraw_from_wallet", {
    p_user_id: user.id,
    p_amount_cents: amountCents,
    p_payout_method: method,
    p_destination: destination,
  })

  if (error) {
    console.error("Withdrawal failed:", error)
    return { error: error.message || "Withdrawal failed" }
  }

  revalidatePath("/dashboard/financials")
  return {
    success: true,
    payoutId,
    message: "Withdrawal request submitted. Processing time varies by method.",
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Admin: Manual Payout Completion
// ═══════════════════════════════════════════════════════════════════════════════

export async function markPayoutCompleted(
  payoutId: string,
  externalReference?: string,
  notes?: string
) {
  const { supabase, userId } = await requireStaffAction("manager")

  let isPlayerPayout = true
  let { data: payout } = await supabase
    .from("player_payouts")
    .select("id, user_id, tournament_id, net_amount_cents")
    .eq("id", payoutId)
    .single()

  if (!payout) {
    const { data: orgPayout } = await supabase
      .from("organizer_payouts")
      .select("id, organizer_id, net_amount_cents")
      .eq("id", payoutId)
      .single()

    if (!orgPayout) return { error: "Payout not found" }
    isPlayerPayout = false
    payout = { ...orgPayout, user_id: orgPayout.organizer_id, tournament_id: null }
  }

  const table = isPlayerPayout ? "player_payouts" : "organizer_payouts"

  const { error } = await supabase
    .from(table)
    .update({
      status: "completed",
      external_reference: externalReference,
      admin_notes: notes,
      processed_by: userId,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", payoutId)

  if (error) return { error: error.message }

  await supabase.from("financial_alerts").insert({
    user_id: payout.user_id,
    tournament_id: payout.tournament_id,
    alert_type: "payout_sent",
    severity: "info",
    title: "Payout Completed",
    message: `Your payout of $${(payout.net_amount_cents / 100).toFixed(2)} has been sent.`,
    action_url: "/dashboard/financials",
  })

  revalidatePath("/dashboard/admin/financials")
  return { success: true }
}

export async function markPayoutFailed(
  payoutId: string,
  reason: string
) {
  const { supabase } = await requireStaffAction("manager")

  let { data: payout } = await supabase
    .from("player_payouts")
    .select("id, user_id, tournament_id")
    .eq("id", payoutId)
    .single()

  const table = payout ? "player_payouts" : "organizer_payouts"

  if (!payout) {
    const { data: orgPayout } = await supabase
      .from("organizer_payouts")
      .select("id, organizer_id")
      .eq("id", payoutId)
      .single()

    if (!orgPayout) return { error: "Payout not found" }
    payout = { id: orgPayout.id, user_id: orgPayout.organizer_id, tournament_id: null }
  }

  const { error } = await supabase
    .from(table)
    .update({
      status: "failed",
      failure_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payoutId)

  if (error) return { error: error.message }

  await supabase.from("financial_alerts").insert({
    user_id: payout.user_id,
    tournament_id: payout.tournament_id,
    alert_type: "payout_failed",
    severity: "error",
    title: "Payout Failed",
    message: `Your payout could not be processed: ${reason}. Please update your payment details.`,
    action_url: "/dashboard/financials/payout-methods",
  })

  revalidatePath("/dashboard/admin/financials")
  return { success: true }
}
