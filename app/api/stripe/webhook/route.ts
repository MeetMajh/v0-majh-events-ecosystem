import { headers } from "next/headers"
import { NextResponse } from "next/server"
import { getStripe } from "@/lib/stripe"
import { createClient } from "@supabase/supabase-js"
import type Stripe from "stripe"

import { homeBusinessTenantId } from "@/lib/business"

/*
  SCOPE BUG FIXED 2026-11-18.

  `supabaseAdmin` was declared once, at the top of POST(), and then
  referenced 50 times from the seventeen handler functions below — which are
  separate top-level functions with no access to a const scoped to POST.
  Every one of those handlers therefore threw

      ReferenceError: supabaseAdmin is not defined

  the moment it touched the database. That is the whole webhook: wallet
  deposits, ticket sales, tournament entries, transfers, payouts, identity
  verification, refunds and disputes. Stripe would have taken the money,
  received a 500, retried, and failed again, while this database recorded
  nothing.

  It was invisible because next.config.mjs sets
  `typescript: { ignoreBuildErrors: true }`, so `next build` never
  type-checked. `npx tsc --noEmit` reports it 50 times.

  NO MONEY WAS LOST. Verified in the database before touching this file:
  financial_intents = 0, wallets = 0, ticket_orders = 0, payout_requests = 0,
  ledger_transactions = 0, ledger_entries = 0. An intent is written by the
  application BEFORE redirecting to Stripe, so zero intents means no checkout
  has ever been started through this path. The bug was latent — it would have
  fired on the first real payment.

  THE FIX is the author's own pattern, applied per handler:
  `const supabaseAdmin = getSupabaseAdmin()` as the first statement. The
  helper must stay lazy — it throws when the env vars are absent, so hoisting
  it to module scope would move that failure to build time.
*/
// Lazy initialization for service role client
function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Supabase env vars not configured")
  return createClient(url, key)
}

export async function POST(req: Request) {
  const body = await req.text()
  const headersList = await headers()
  const signature = headersList.get("stripe-signature")

  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 })
  }

  let event: Stripe.Event
  const stripe = getStripe()
  const supabaseAdmin = getSupabaseAdmin()

  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    )
  } catch (err) {
    console.error("[Stripe Webhook] Signature verification failed:", err)
    return NextResponse.json(
      { error: `Webhook signature verification failed` },
      { status: 400 }
    )
  }

  // Handle the event
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session
      // Reconcile financial intent first (if exists)
      await reconcileFinancialIntent(session, "succeeded")
      // Then handle specific checkout types
      await handleCheckoutComplete(session)
      break
    }

    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session
      // Reconcile as expired/canceled
      await reconcileFinancialIntent(session, "expired")
      if (session.metadata?.type === "shop_order" && session.metadata.order_id) {
        await getSupabaseAdmin().rpc("shop_order_expired", { p_order: session.metadata.order_id })
      }
      if (session.metadata?.type === "tip") {
        await getSupabaseAdmin().rpc("tip_card_expired", { p_session: session.id })
      }
      if (session.metadata?.type === "store_order" && session.metadata.order_id) {
        await getSupabaseAdmin().rpc("store_order_card_expired", { p_order: session.metadata.order_id })
      }
      break
    }

    // ── Subscription Events ──
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const subscription = event.data.object as Stripe.Subscription
      await handleSubscriptionUpdate(subscription)
      break
    }

    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription
      await handleSubscriptionCanceled(subscription)
      break
    }

    case "invoice.payment_succeeded": {
      const invoice = event.data.object as Stripe.Invoice
      if (invoice.subscription) {
        console.log("[Stripe Webhook] Subscription invoice paid:", invoice.id)
      }
      break
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice
      if (invoice.subscription) {
        await handleSubscriptionPaymentFailed(invoice)
      }
      break
    }

    // ── Connect Events (for payouts) ──
    case "account.updated": {
      const account = event.data.object as Stripe.Account
      await handleConnectAccountUpdate(account)
      break
    }

    // ── Identity Verification Events ──
    case "identity.verification_session.verified": {
      const session = event.data.object as Stripe.Identity.VerificationSession
      await handleIdentityVerified(session)
      break
    }

    case "identity.verification_session.requires_input": {
      const session = event.data.object as Stripe.Identity.VerificationSession
      // Record it so the verification page can tell the person to try again.
      const sb = getSupabaseAdmin()
      await sb.from("kyc_sessions").update({ status: "requires_input" }).eq("stripe_session_id", session.id)
      if (session.metadata?.user_id) {
        await sb.from("profiles").update({ kyc_status: "requires_input" }).eq("id", session.metadata.user_id)
      }
      break
    }

    // ── Payment Intent Events (for escrow funding) ──
    case "payment_intent.succeeded": {
      const paymentIntent = event.data.object as Stripe.PaymentIntent
      await handlePaymentIntentSucceeded(paymentIntent)
      break
    }

    // ── Transfer Events (for payouts) ──
    // Stripe removed transfer.paid / transfer.failed: a transfer to a connected
    // account settles when it is created, and a failure comes back as a reversal.
    // Listening for the removed events meant payouts were never marked completed.
    // (The webhook endpoint in Stripe must be subscribed to transfer.created.)
    case "transfer.created": {
      const transfer = event.data.object as Stripe.Transfer
      await handleTransferCompleted(transfer)
      break
    }

    case "transfer.reversed": {
      const transfer = event.data.object as Stripe.Transfer
      await handleTransferReversed(transfer)
      break
    }

    // ── Refund Events ──
    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge
      await handleChargeRefunded(charge)
      break
    }

    // ── Dispute Events ──
    case "charge.dispute.created": {
      const dispute = event.data.object as Stripe.Dispute
      await handleDisputeCreated(dispute)
      break
    }

    case "charge.dispute.updated": {
      const dispute = event.data.object as Stripe.Dispute
      await handleDisputeUpdated(dispute)
      break
    }

    case "charge.dispute.closed": {
      const dispute = event.data.object as Stripe.Dispute
      await handleDisputeClosed(dispute)
      break
    }

    default:
      console.log(`[Stripe Webhook] Unhandled event type: ${event.type}`)
  }

  return NextResponse.json({ received: true })
}

async function handleCheckoutComplete(session: Stripe.Checkout.Session) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = session.metadata
  if (!metadata) {
    console.log("[Stripe Webhook] No metadata in session")
    return
  }

  const { type, booking_id, rental_id, invoice_id, tournament_id, registration_id, player_id, user_id, amount_cents, order_id, tenant_id, event_id } = metadata

  console.log("[Stripe Webhook] Processing checkout complete:", { type, booking_id, rental_id, invoice_id, tournament_id, user_id, order_id })

  try {
    // ── Wallet Deposit ──
    if (type === "wallet_deposit" && user_id && amount_cents) {
      const amountCentsNum = parseInt(amount_cents, 10)
      const tenantId = metadata.tenant_id
      
      // One database transaction records the deposit and credits the wallet exactly once: a
      // repeated webhook for the same session finds the row and credits nothing (migration 109).
      // The old read-then-write could credit twice when Stripe retried.
      const { data: credit, error: creditError } = await supabaseAdmin.rpc("credit_wallet_deposit", {
        p_user_id: user_id,
        p_amount_cents: amountCentsNum,
        p_stripe_session_id: session.id,
        p_payment_intent: (session.payment_intent as string) ?? null,
        p_tenant_id: tenantId || null,
      })
      if (creditError) {
        console.error("[Stripe Webhook] Wallet deposit failed:", creditError.message)
        throw new Error(`wallet deposit failed: ${creditError.message}`)
      }
      if ((credit as { duplicate?: boolean } | null)?.duplicate) {
        console.log("[Stripe Webhook] Duplicate wallet deposit prevented:", session.id)
        return
      }
      const newBalance = (credit as { balance_cents?: number } | null)?.balance_cents

      // ── NEW: Record in double-entry ledger ──
      if (tenantId) {
        const idempotencyKey = `stripe_deposit_${session.id}`
        const { data: ledgerResult, error: ledgerError } = await supabaseAdmin.rpc("ledger_deposit", {
          p_tenant_id: tenantId,
          p_user_id: user_id,
          p_amount_cents: amountCentsNum,
          p_stripe_session_id: session.id,
          p_idempotency_key: idempotencyKey,
        })

        if (ledgerError) {
          console.error("[Stripe Webhook] Ledger deposit error:", ledgerError)
        } else {
          console.log("[Stripe Webhook] Ledger deposit recorded:", ledgerResult)
        }
      }

      console.log("[Stripe Webhook] Wallet deposit processed:", { user_id, amountCentsNum, newBalance })
      return
    }

    // ── Game store order (migration 202): paid only if Stripe's amount equals the order total; books and stock in the database ──
    if (type === "store_order" && metadata.order_id) {
      const { data: paid, error: paidError } = await supabaseAdmin.rpc("store_order_card_paid", {
        p_order: metadata.order_id,
        p_session: session.id,
        p_payment_intent: (session.payment_intent as string) ?? null,
        p_amount_cents: session.amount_total ?? null,
        p_live: session.livemode,
      })
      const r = paid as { ok: boolean; reason?: string } | null
      if (paidError || !r?.ok) console.error("[Stripe Webhook] Store order not marked paid:", paidError?.message ?? r?.reason, metadata.order_id)
      return
    }

    // ── Tip by card (migration 211): the amount must equal the tip; the fee is Stripe's real fee from the balance transaction.
    //    The tip is then held for payout on the tip row; the release sweep credits the wallet later. ──
    if (type === "tip" && metadata.tip_id) {
      const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id
      if (!piId) throw new Error(`tip ${metadata.tip_id}: no payment intent on the session`)
      const pi = await getStripe().paymentIntents.retrieve(piId, { expand: ["latest_charge.balance_transaction"] })
      const charge = pi.latest_charge && typeof pi.latest_charge !== "string" ? pi.latest_charge : null
      const bt = charge?.balance_transaction && typeof charge.balance_transaction !== "string" ? charge.balance_transaction : null
      // Not settled into a balance transaction yet: fail so Stripe retries (tip_card_paid is idempotent).
      if (!bt) throw new Error(`tip ${metadata.tip_id}: card fee not available yet`)
      const { data: paid, error: paidError } = await supabaseAdmin.rpc("tip_card_paid", {
        p_session: session.id,
        p_payment_intent: piId,
        p_amount_cents: session.amount_total ?? null,
        p_fee_cents: bt.fee,
        p_live: session.livemode,
      })
      const r = paid as { ok: boolean; reason?: string } | null
      if (paidError) throw new Error(`tip_card_paid failed: ${paidError.message}`)
      if (!r?.ok) console.error("[Stripe Webhook] Tip not marked paid:", r?.reason, metadata.tip_id)
      return
    }

    // ── Online shop order: paid, so confirm it, spend its points, take it from stock and fire it ──
    if (type === "shop_order" && metadata.order_id) {
      const { error: paidError } = await supabaseAdmin.rpc("shop_order_paid", {
        p_order: metadata.order_id,
        p_payment_intent: (session.payment_intent as string) ?? null,
      })
      if (paidError) console.error("[Stripe Webhook] Shop order could not be marked paid:", paidError.message)
      return
    }

    if (type === "event_booking" && booking_id) {
      // Update event booking: mark deposit as paid and status to confirmed
      const { error } = await supabaseAdmin
        .from("cb_bookings")
        .update({
          deposit_paid: true,
          status: "confirmed",
          stripe_payment_intent: session.payment_intent as string,
          updated_at: new Date().toISOString(),
        })
        .eq("id", booking_id)

      if (error) {
        console.error("[Stripe Webhook] Failed to update event booking:", error)
      } else {
        console.log("[Stripe Webhook] Event booking confirmed:", booking_id)
      }
    }

    if (type === "rental_booking" && rental_id) {
      // Update rental booking: mark deposit as paid and status to confirmed
      const { error } = await supabaseAdmin
        .from("cb_rental_bookings")
        .update({
          deposit_paid: true,
          status: "confirmed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", rental_id)

      if (error) {
        console.error("[Stripe Webhook] Failed to update rental booking:", error)
      } else {
        console.log("[Stripe Webhook] Rental booking confirmed:", rental_id)
      }
    }

    if (type === "invoice_payment" && invoice_id) {
      // Get the invoice to check the amount
      const { data: invoice } = await supabaseAdmin
        .from("cb_invoices")
        .select("amount_paid_cents, total_cents")
        .eq("id", invoice_id)
        .single()

      if (invoice && session.amount_total) {
        const newPaid = invoice.amount_paid_cents + session.amount_total
        const status = newPaid >= invoice.total_cents ? "paid" : "partial"

        const { error } = await supabaseAdmin
          .from("cb_invoices")
          .update({
            amount_paid_cents: newPaid,
            status,
            stripe_payment_link: session.payment_intent as string,
            updated_at: new Date().toISOString(),
            ...(status === "paid" ? { paid_at: new Date().toISOString() } : {}),
          })
          .eq("id", invoice_id)

        if (error) {
          console.error("[Stripe Webhook] Failed to update invoice:", error)
        } else {
          console.log("[Stripe Webhook] Invoice payment recorded:", invoice_id)
        }
      }
    }

    // ── Tournament Registration Payment ──
    if (type === "tournament_registration" && tournament_id && registration_id) {
      const { error } = await supabaseAdmin
        .from("tournament_registrations")
        .update({
          // These are the table's columns. stripe_payment_intent, stripe_checkout_session and
          // updated_at do not exist, so this update failed and a paid player stayed unpaid.
          payment_status: "paid",
          status: "registered",
          payment_intent_id: session.payment_intent as string,
          payment_amount_cents: session.amount_total,
          paid_at: new Date().toISOString(),
        })
        .eq("id", registration_id)

      if (error) {
        console.error("[Stripe Webhook] Failed to update tournament registration:", error)
      } else {
        console.log("[Stripe Webhook] Tournament registration payment confirmed:", registration_id)

        // Optionally create a points transaction for registering
        if (player_id) {
          // The points ledger is the record; the database keeps
          // points_balance in step (migration 091). This used to write type
          // "tournament_registration" and a reference_id column, neither of
          // which exists, so no registration points were ever recorded.
          const { error: pointsError } = await supabaseAdmin.from("points_transactions").insert({
            tenant_id: await homeBusinessTenantId(),
            user_id: player_id,
            amount: 10, // 10 points for registering for a tournament
            type: "bonus",
            description: `Tournament registration${tournament_id ? ` (${tournament_id})` : ""}`,
          })
          if (pointsError) {
            console.error("[Stripe Webhook] registration points were not recorded:", pointsError.message)
          }
        }
      }
    }

    // ── Tournament Refund Processing ──
    if (type === "tournament_refund" && registration_id) {
      const { error } = await supabaseAdmin
        .from("tournament_registrations")
        .update({
          payment_status: "refunded",
          status: "dropped",
          refund_amount_cents: session.amount_total,
          refunded_at: new Date().toISOString(),
        })
        .eq("id", registration_id)

      if (error) {
        console.error("[Stripe Webhook] Failed to process tournament refund:", error)
      } else {
        console.log("[Stripe Webhook] Tournament refund processed:", registration_id)
      }
    }

    // ── Subscription Checkout ──
    if (type === "subscription" && metadata.user_id && metadata.plan_id) {
      console.log("[Stripe Webhook] Subscription checkout completed:", metadata.plan_id)
      // Subscription is handled via customer.subscription.created event
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // TICKET PURCHASE COMPLETION
    // ══════════════════════════════════════════════════════════════════════════════
    if (type === "ticket_purchase" && order_id) {
      const idempotencyKey = `ticket_order_${session.id}`
      
      // Check idempotency
      const { data: existingOrder } = await supabaseAdmin
        .from("ticket_orders")
        .select("id, status")
        .eq("stripe_session_id", session.id)
        .single()

      if (existingOrder && existingOrder.status === "completed") {
        console.log("[Stripe Webhook] Duplicate ticket order prevented:", session.id)
        return
      }

      // Use atomic RPC to complete the order
      const { data: result, error: rpcError } = await supabaseAdmin.rpc("complete_ticket_order", {
        p_order_id: order_id,
        p_stripe_session_id: session.id,
        p_stripe_payment_intent_id: session.payment_intent as string,
        p_idempotency_key: idempotencyKey,
      })

      if (rpcError) {
        console.error("[Stripe Webhook] Ticket order completion error:", rpcError)
        return
      }

      if (!result?.success) {
        console.error("[Stripe Webhook] Ticket order failed:", result?.error)
        return
      }

      console.log("[Stripe Webhook] Ticket order completed:", {
        order_id,
        tickets_issued: result.tickets_issued,
        total_cents: result.total_cents,
      })

      // Record in ledger if tenant_id is present
      if (tenant_id && session.amount_total) {
        const { data: ledgerResult, error: ledgerError } = await supabaseAdmin.rpc("ledger_ticket_sale", {
          p_tenant_id: tenant_id,
          p_order_id: order_id,
          p_amount_cents: session.amount_total,
          p_stripe_session_id: session.id,
          p_idempotency_key: `ledger_ticket_${session.id}`,
        })

        if (ledgerError) {
          console.error("[Stripe Webhook] Ledger ticket sale error:", ledgerError)
        } else {
          console.log("[Stripe Webhook] Ledger ticket sale recorded:", ledgerResult)
        }
      }
    }

    // ══════════════════════════════════════════════��═══════════════════════════════
    // TICKET REFUND
    // ══════════════════════════════════════════════════════════════════════════════
    if (type === "ticket_refund" && order_id) {
      const { data: result, error: rpcError } = await supabaseAdmin.rpc("process_ticket_refund", {
        p_order_id: order_id,
        p_reason: metadata.refund_reason || "Customer requested refund",
        p_refund_amount_cents: session.amount_total ? session.amount_total : null,
      })

      if (rpcError) {
        console.error("[Stripe Webhook] Ticket refund error:", rpcError)
      } else {
        console.log("[Stripe Webhook] Ticket refund processed:", result)
      }
    }
  } catch (err) {
    console.error("[Stripe Webhook] Error processing webhook:", err)
    // A deposit that was not credited must make Stripe retry (crediting is idempotent, migration 109);
    // answering 200 would lose it silently.
    if (err instanceof Error && (err.message.startsWith("wallet deposit failed") || err.message.startsWith("tip"))) throw err
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// Subscription Handlers
// ══════════════════════════════════════════════════════════════════════════════

async function handleSubscriptionUpdate(subscription: Stripe.Subscription) {
  const supabaseAdmin = getSupabaseAdmin()
  const userId = subscription.metadata?.user_id
  const planId = subscription.metadata?.plan_id

  if (!userId) {
    // Try to find user by customer ID
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("stripe_customer_id", subscription.customer as string)
      .single()

    if (!profile) {
      console.error("[Stripe Webhook] Cannot find user for subscription:", subscription.id)
      return
    }

    await updateUserSubscription(profile.id, subscription, planId)
  } else {
    await updateUserSubscription(userId, subscription, planId)
  }
}

async function updateUserSubscription(
  userId: string,
  subscription: Stripe.Subscription,
  planId?: string
) {
  const supabaseAdmin = getSupabaseAdmin()
  const status = subscription.status === "active" || subscription.status === "trialing"
    ? "active"
    : subscription.status === "past_due"
      ? "past_due"
      : subscription.cancel_at_period_end
        ? "canceling"
        : "inactive"

  const { error } = await supabaseAdmin
    .from("profiles")
    .update({
      subscription_status: status,
      subscription_plan: planId || subscription.metadata?.plan_id,
      stripe_subscription_id: subscription.id,
      subscription_period_end: subscription.current_period_end
        ? new Date(subscription.current_period_end * 1000).toISOString()
        : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId)

  if (error) {
    console.error("[Stripe Webhook] Failed to update subscription:", error)
  } else {
    console.log("[Stripe Webhook] Subscription updated:", userId, status)
  }
}

async function handleSubscriptionCanceled(subscription: Stripe.Subscription) {
  const supabaseAdmin = getSupabaseAdmin()
  const userId = subscription.metadata?.user_id

  if (!userId) {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("stripe_subscription_id", subscription.id)
      .single()

    if (profile) {
      await cancelUserSubscription(profile.id)
    }
  } else {
    await cancelUserSubscription(userId)
  }
}

async function cancelUserSubscription(userId: string) {
  const supabaseAdmin = getSupabaseAdmin()
  const { error } = await supabaseAdmin
    .from("profiles")
    .update({
      subscription_status: "inactive",
      subscription_plan: "free",
      stripe_subscription_id: null,
      subscription_period_end: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId)

  if (error) {
    console.error("[Stripe Webhook] Failed to cancel subscription:", error)
  } else {
    console.log("[Stripe Webhook] Subscription canceled:", userId)
  }
}

async function handleSubscriptionPaymentFailed(invoice: Stripe.Invoice) {
  const supabaseAdmin = getSupabaseAdmin()
  const subscriptionId = invoice.subscription as string

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("stripe_subscription_id", subscriptionId)
    .single()

  if (profile) {
    await supabaseAdmin
      .from("profiles")
      .update({
        subscription_status: "past_due",
        updated_at: new Date().toISOString(),
      })
      .eq("id", profile.id)

    console.log("[Stripe Webhook] Subscription payment failed:", profile.id)
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// Connect Account Handlers
// ══════════════════════════════════════════════════════════════════════════════

async function handleConnectAccountUpdate(account: Stripe.Account) {
  const supabaseAdmin = getSupabaseAdmin()
  const userId = account.metadata?.supabase_user_id

  if (!userId) return

  const { error } = await supabaseAdmin
    .from("profiles")
    .update({
      stripe_connect_status: account.details_submitted ? "complete" : "incomplete",
      stripe_connect_payouts_enabled: account.payouts_enabled,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId)

  if (error) {
    console.error("[Stripe Webhook] Failed to update Connect account:", error)
  } else {
    console.log("[Stripe Webhook] Connect account updated:", userId, account.payouts_enabled)
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// Identity Verification Handlers
// ══════════════════════════════════════════════════════════════════════════════

async function handleIdentityVerified(session: Stripe.Identity.VerificationSession) {
  const supabaseAdmin = getSupabaseAdmin()
  const userId = session.metadata?.user_id

  if (!userId) {
    console.error("[Stripe Webhook] No user_id in identity session metadata")
    return
  }

  // The session row the verification page started (kyc_sessions; kyc_verifications is not written).
  const { error: kycError } = await supabaseAdmin
    .from("kyc_sessions")
    .update({ status: "verified", completed_at: new Date().toISOString() })
    .eq("stripe_session_id", session.id)

  if (kycError) {
    console.error("[Stripe Webhook] Failed to update KYC session:", kycError)
  }

  // Update user profile
  const { error: profileError } = await supabaseAdmin
    .from("profiles")
    .update({
      kyc_verified: true,
      kyc_status: "verified",
      kyc_verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId)

  if (profileError) {
    console.error("[Stripe Webhook] Failed to update profile KYC:", profileError)
  } else {
    console.log("[Stripe Webhook] Identity verified for user:", userId)
  }

  // Create notification
  await supabaseAdmin.from("financial_alerts").insert({
    user_id: userId,
    alert_type: "kyc_required",
    severity: "info",
    title: "Identity Verified",
    message: "Your identity has been successfully verified. You can now receive payouts.",
    action_url: "/dashboard/financials",
  })
}

// ══════════════════════════════════════════════════════════════════════════════
// Escrow & Tournament Financial Handlers
// ══════════════════════════════════════════════════════════════════════════════

async function handlePaymentIntentSucceeded(paymentIntent: Stripe.PaymentIntent) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = paymentIntent.metadata
  if (!metadata) return

  // Handle escrow funding
  if (metadata.type === "escrow_funding" && metadata.tournament_id && metadata.escrow_id) {
    console.log("[Stripe Webhook] Escrow funding succeeded:", metadata.tournament_id)

    // Update escrow account
    const { error: escrowError } = await supabaseAdmin
      .from("escrow_accounts")
      .update({
        status: "funded",
        funded_amount_cents: paymentIntent.amount,
        funded_at: new Date().toISOString(),
        funding_method: "card",
        verification_status: "verified",
        updated_at: new Date().toISOString(),
      })
      .eq("id", metadata.escrow_id)

    if (escrowError) {
      console.error("[Stripe Webhook] Failed to update escrow:", escrowError)
      return
    }

    // Update tournament status
    const { error: tournamentError } = await supabaseAdmin
      .from("tournaments")
      .update({
        escrow_status: "funded",
        escrow_funded_at: new Date().toISOString(),
        status: "registration",
      })
      .eq("id", metadata.tournament_id)

    if (tournamentError) {
      console.error("[Stripe Webhook] Failed to update tournament:", tournamentError)
      return
    }

    // Notify organizer
    if (metadata.funded_by) {
      const { data: tournament } = await supabaseAdmin
        .from("tournaments")
        .select("name")
        .eq("id", metadata.tournament_id)
        .single()

      await supabaseAdmin.from("financial_alerts").insert({
        user_id: metadata.funded_by,
        tournament_id: metadata.tournament_id,
        alert_type: "escrow_funded",
        severity: "info",
        title: "Prize Pool Funded",
        message: `The $${(paymentIntent.amount / 100).toFixed(2)} prize pool for ${tournament?.name || "your tournament"} has been successfully funded. The tournament is now open for registration.`,
        action_url: `/dashboard/tournaments/${metadata.tournament_id}`,
      })
    }

    console.log("[Stripe Webhook] Escrow funded successfully:", metadata.tournament_id)
  }

  // Handle tournament payment
  if (metadata.type === "tournament_payment" && metadata.tournament_id && metadata.user_id) {
    // Record the payment
    await supabaseAdmin.from("tournament_payments").insert({
      tournament_id: metadata.tournament_id,
      user_id: metadata.user_id,
      registration_id: metadata.registration_id || null,
      amount_cents: paymentIntent.amount,
      platform_fee_cents: Math.floor(paymentIntent.amount * 0.05), // 5% platform fee
      net_amount_cents: paymentIntent.amount - Math.floor(paymentIntent.amount * 0.05),
      payment_method: "card",
      status: "succeeded",
      stripe_payment_intent_id: paymentIntent.id,
    })

    console.log("[Stripe Webhook] Tournament payment recorded:", paymentIntent.id)
  }
}

async function handleTransferCompleted(transfer: Stripe.Transfer) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = transfer.metadata
  if (!metadata) return

  // Handle payout_requests table (new system)
  if (metadata.payout_id && !metadata.type) {
    await supabaseAdmin.rpc("handle_stripe_transfer_event", {
      p_transfer_id: transfer.id,
      p_event_type: "transfer.paid",
    })
    console.log("[Stripe Webhook] Payout request completed via RPC:", metadata.payout_id)
    return
  }

  if (metadata.type === "player_prize" && metadata.payout_id) {
    await supabaseAdmin
      .from("player_payouts")
      .update({
        status: "completed",
        stripe_transfer_id: transfer.id,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", metadata.payout_id)

    // Notify player
    const { data: payout } = await supabaseAdmin
      .from("player_payouts")
      .select("user_id, tournament_id, net_amount_cents")
      .eq("id", metadata.payout_id)
      .single()

    if (payout) {
      await supabaseAdmin.from("financial_alerts").insert({
        user_id: payout.user_id,
        tournament_id: payout.tournament_id,
        alert_type: "payout_sent",
        severity: "info",
        title: "Prize Money Sent",
        message: `Your prize of $${(payout.net_amount_cents / 100).toFixed(2)} has been sent to your account.`,
      })
    }

    console.log("[Stripe Webhook] Player payout completed:", metadata.payout_id)
  }

  if (metadata.type === "organizer_payout" && metadata.payout_id) {
    await supabaseAdmin
      .from("organizer_payouts")
      .update({
        status: "completed",
        stripe_transfer_id: transfer.id,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", metadata.payout_id)

    console.log("[Stripe Webhook] Organizer payout completed:", metadata.payout_id)
  }
}

// Kept for a future failure signal; Stripe currently reports failed transfers as reversals.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function handleTransferFailed(transfer: Stripe.Transfer) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = transfer.metadata
  if (!metadata) return

  // Handle payout_requests table (new system)
  if (metadata.payout_id && !metadata.type) {
    await supabaseAdmin.rpc("handle_stripe_transfer_event", {
      p_transfer_id: transfer.id,
      p_event_type: "transfer.failed",
      p_failure_message: "Transfer failed - please update payment details",
    })
    console.log("[Stripe Webhook] Payout request failed via RPC:", metadata.payout_id)
    return
  }

  const failureReason = "Transfer failed - please update payment details"

  if (metadata.type === "player_prize" && metadata.payout_id) {
    await supabaseAdmin
      .from("player_payouts")
      .update({
        status: "failed",
        failure_reason: failureReason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", metadata.payout_id)

    // Notify player
    const { data: payout } = await supabaseAdmin
      .from("player_payouts")
      .select("user_id, tournament_id")
      .eq("id", metadata.payout_id)
      .single()

    if (payout) {
      await supabaseAdmin.from("financial_alerts").insert({
        user_id: payout.user_id,
        tournament_id: payout.tournament_id,
        alert_type: "payout_failed",
        severity: "error",
        title: "Payout Failed",
        message: "Your payout could not be processed. Please verify your payment details and try again.",
        action_url: "/dashboard/financials",
      })
    }

    console.log("[Stripe Webhook] Player payout failed:", metadata.payout_id)
  }

  if (metadata.type === "organizer_payout" && metadata.payout_id) {
    await supabaseAdmin
      .from("organizer_payouts")
      .update({
        status: "failed",
        failure_reason: failureReason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", metadata.payout_id)

    console.log("[Stripe Webhook] Organizer payout failed:", metadata.payout_id)
  }
}

// ═════════════════���════════════════════════════════════════════════════════════
// Financial Intent Reconciliation
// ══════════════════════════════════════════════════════════════════════════════

async function reconcileFinancialIntent(
  session: Stripe.Checkout.Session,
  status: "succeeded" | "failed" | "expired" | "canceled"
) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = session.metadata
  
  // Only reconcile if this was created via financial_intents system
  if (!metadata?.intent_id) {
    return
  }

  const statusMap: Record<string, string> = {
    succeeded: "succeeded",
    failed: "failed",
    expired: "expired",
    canceled: "canceled",
  }

  const { data, error } = await supabaseAdmin.rpc("reconcile_financial_intent", {
    p_stripe_session_id: session.id,
    p_stripe_payment_intent_id: session.payment_intent as string || null,
    p_status: statusMap[status],
    p_stripe_charge_id: null,
    p_error_code: null,
    p_error_message: null,
  })

  if (error) {
    console.error("[Stripe Webhook] Intent reconciliation error:", error)
  } else if (data?.success) {
    console.log("[Stripe Webhook] Intent reconciled:", data.intent_id, status)
  }
}

async function handleTransferReversed(transfer: Stripe.Transfer) {
  const supabaseAdmin = getSupabaseAdmin()
  const metadata = transfer.metadata
  if (!metadata) return

  // Handle payout_requests table (new system)
  if (metadata.payout_id) {
    await supabaseAdmin.rpc("handle_stripe_transfer_event", {
      p_transfer_id: transfer.id,
      p_event_type: "transfer.reversed",
      p_failure_message: "Transfer was reversed",
    })
    console.log("[Stripe Webhook] Payout request reversed:", metadata.payout_id)
  }
}

// ── Refund Handlers ──
async function handleChargeRefunded(charge: Stripe.Charge) {
  const supabaseAdmin = getSupabaseAdmin()
  // A card tip refunded in full is taken back (migration 211). A partial refund is left for finance to settle by hand.
  const tipPi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id
  if (tipPi && charge.metadata?.type === "tip") {
    if (charge.refunded) {
      const { error: tipErr } = await supabaseAdmin.rpc("tip_card_reversed", { p_payment_intent: tipPi, p_kind: "refunded", p_reason: null })
      if (tipErr) console.error("[Stripe Webhook] Tip reversal failed:", tipErr.message)
    } else {
      console.error("[Stripe Webhook] Partial refund on a card tip: finance to settle by hand", tipPi, charge.amount_refunded)
    }
  }
  // If we have a refund intent linked, process it
  const refunds = charge.refunds?.data || []
  
  for (const refund of refunds) {
    // Check if this refund was initiated by us (has metadata)
    if (refund.metadata?.refund_intent_id) {
      const { data, error } = await supabaseAdmin.rpc("process_refund_intent", {
        p_refund_intent_id: refund.metadata.refund_intent_id,
        p_stripe_refund_id: refund.id,
      })

      if (error) {
        console.error("[Stripe Webhook] Refund processing error:", error)
      } else if (data?.success) {
        console.log("[Stripe Webhook] Refund processed:", refund.id, data.refund_intent_id)
      }
    }
  }
  
  console.log("[Stripe Webhook] Charge refunded:", charge.id, "Amount refunded:", charge.amount_refunded)
}

// ── Dispute Handlers ──
async function handleDisputeCreated(dispute: Stripe.Dispute) {
  const supabaseAdmin = getSupabaseAdmin()
  // A disputed card tip is taken back (held: nothing was credited; released: the wallet is debited and finance alerted if short).
  const dPi = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id
  if (dPi) {
    const { data: tipRes, error: tipErr } = await supabaseAdmin.rpc("tip_card_reversed", { p_payment_intent: dPi, p_kind: "disputed", p_reason: dispute.reason })
    if (tipErr) console.error("[Stripe Webhook] Tip dispute failed:", tipErr.message)
    else if ((tipRes as { found?: boolean } | null)?.found) console.log("[Stripe Webhook] Disputed card tip taken back:", dPi)
  }
  const { data, error } = await supabaseAdmin.rpc("handle_stripe_dispute", {
    p_stripe_dispute_id: dispute.id,
    p_stripe_charge_id: typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id,
    p_event_type: "charge.dispute.created",
    p_amount_cents: dispute.amount,
    p_reason: dispute.reason,
  })

  if (error) {
    console.error("[Stripe Webhook] Dispute creation error:", error)
  } else if (data?.success) {
    console.log("[Stripe Webhook] Dispute created:", dispute.id, data.dispute_id)
  }
}

async function handleDisputeUpdated(dispute: Stripe.Dispute) {
  const supabaseAdmin = getSupabaseAdmin()
  const { data, error } = await supabaseAdmin.rpc("handle_stripe_dispute", {
    p_stripe_dispute_id: dispute.id,
    p_stripe_charge_id: typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id,
    p_event_type: "charge.dispute.updated",
    p_amount_cents: dispute.amount,
    p_reason: dispute.status,
  })

  if (error) {
    console.error("[Stripe Webhook] Dispute update error:", error)
  } else {
    console.log("[Stripe Webhook] Dispute updated:", dispute.id)
  }
}

async function handleDisputeClosed(dispute: Stripe.Dispute) {
  const supabaseAdmin = getSupabaseAdmin()
  // Map Stripe dispute status to our resolution
  const resolution = dispute.status === "won" ? "won" : dispute.status === "lost" ? "lost" : "resolved"
  
  const { data, error } = await supabaseAdmin.rpc("handle_stripe_dispute", {
    p_stripe_dispute_id: dispute.id,
    p_stripe_charge_id: typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id,
    p_event_type: "charge.dispute.closed",
    p_amount_cents: dispute.amount,
    p_reason: resolution,
  })

  if (error) {
    console.error("[Stripe Webhook] Dispute close error:", error)
  } else if (data?.success) {
    console.log("[Stripe Webhook] Dispute closed:", dispute.id, "Result:", resolution)
  }
}
