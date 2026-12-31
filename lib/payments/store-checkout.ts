import "server-only"
import type { User } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { createSquarePaymentLink, refundSquarePayment, squareConfigured } from "@/lib/square"
import { createConnectPaymentLink, refundConnectPayment, squareConnectConfigured } from "@/lib/square-connect"
import type { StoreOrderRoute } from "@/lib/stores/payments"

/*
  Store-order adapters, one per payment provider (migration 229). The checkout route asks the provider layer which provider takes
  card orders at a store (public.store_card_provider -> payment_provider_for('store_checkout', business)) and calls that adapter;
  refunds go to the adapter named by the order's charge_route. Each adapter only talks to its provider: the database functions
  decide and record everything (store_order_*). Adding a provider = an entry here plus its rows in core.payment_*.
*/

export type PlacedOrder = { order?: string; number?: string; total_cents?: number; tax_cents?: number; store_name?: string; slug?: string
  lines?: Array<{ name: string; qty: number; unit_price_cents: number }> }
export type CheckoutContext = { placed: PlacedOrder; storeId: string; origin: string; user: User }
export type CheckoutResult = { ok: true; url: string } | { ok: false; reason: string; status: number }

type Adapter = {
  /** The provider's keys are present on this deployment. */
  configured: () => boolean
  startCheckout: (ctx: CheckoutContext) => Promise<CheckoutResult>
  refund: (orderId: string, amountCents: number, reason: string) => Promise<{ ok: true; refundId: string } | { ok: false; reason: string }>
}

const failed = (reason: string, status = 502): CheckoutResult => ({ ok: false, reason, status })

const square: Adapter = {
  configured: squareConfigured,
  async startCheckout({ placed, origin, user }) {
    const admin = createAdminClient()
    try {
      const { data: t } = await admin.rpc("store_order_square_target", { p_order: placed.order })
      const target = t as { ok: boolean; reason?: string; existing?: boolean; url?: string; number?: string; store_name?: string
        lines?: Array<{ name: string; qty: number; unit_price_cents: number }>; tax_cents?: number; total_cents?: number; jurisdiction?: string | null } | null
      if (!target?.ok) throw new Error(target?.reason ?? "could not start the Square checkout")
      if (target.existing && target.url) return { ok: true, url: target.url }
      const link = await createSquarePaymentLink({
        orderId: placed.order!, number: target.number!, storeName: target.store_name ?? placed.store_name ?? "MAJH",
        redirectUrl: `${origin}/api/stores/checkout/square-return?order=${placed.order}`, buyerEmail: user.email ?? null,
        lines: target.lines ?? [], taxCents: target.tax_cents ?? 0, jurisdiction: target.jurisdiction ?? null,
      })
      if (link.totalCents != null && link.totalCents !== target.total_cents) {
        await admin.rpc("store_order_card_expired", { p_order: placed.order })
        return failed("The card total didn't match the order. Nothing was charged; please try again.", 500)
      }
      await admin.rpc("store_order_square_link", { p_order: placed.order, p_link: link.id, p_square_order: link.squareOrderId, p_url: link.url })
      return { ok: true, url: link.url }
    } catch (err) {
      await admin.rpc("store_order_card_expired", { p_order: placed.order })
      return failed(`Card payment isn't available right now (${err instanceof Error ? err.message : "Square error"}). Nothing was charged.`)
    }
  },
  async refund(orderId, amountCents, reason) {
    const admin = createAdminClient()
    const { data: o } = await admin.from("store_orders").select("square_payment_id").eq("id", orderId).maybeSingle()
    if (!o?.square_payment_id) return { ok: false, reason: "No Square payment is recorded for this order." }
    try {
      const refund = await refundSquarePayment(orderId, o.square_payment_id, amountCents, reason)
      await admin.rpc("store_order_square_refunded", { p_order: orderId, p_refund: refund.id })
      return { ok: true, refundId: refund.id }
    } catch (err) {
      return { ok: false, reason: `Square refused the refund: ${err instanceof Error ? err.message : "Square error"}` }
    }
  },
}

const stripeAdapter: Adapter = {
  configured: () => !!process.env.STRIPE_SECRET_KEY,
  async startCheckout({ placed, storeId, origin, user }) {
    const admin = createAdminClient()
    try {
      const { data: target, error: targetError } = await admin.rpc("store_order_card_target", { p_order: placed.order })
      const route = target as StoreOrderRoute | null
      if (targetError || !route?.ok) throw new Error(targetError?.message ?? "could not decide where to charge")
      const on = route.route === "direct" && route.account ? { stripeAccount: route.account } : {}
      const lines = (placed.lines ?? []).map((l) => ({
        price_data: { currency: "usd", product_data: { name: l.name }, unit_amount: l.unit_price_cents }, quantity: l.qty,
      }))
      if ((placed.tax_cents ?? 0) > 0) lines.push({ price_data: { currency: "usd", product_data: { name: "Sales tax" }, unit_amount: placed.tax_cents! }, quantity: 1 })
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        customer_email: user.email ?? undefined,
        line_items: lines,
        payment_intent_data: {
          description: `${placed.store_name}: order ${placed.number}`,
          metadata: { type: "store_order", order_id: placed.order! },
          ...(route.route === "direct" && route.fee_cents > 0 ? { application_fee_amount: route.fee_cents } : {}),
        },
        metadata: { type: "store_order", order_id: placed.order!, store_id: storeId, user_id: user.id, route: route.route },
        success_url: `${origin}/api/stores/checkout/return?order=${placed.order}&session={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/stores/${placed.slug}?unpaid=${encodeURIComponent(placed.number!)}`,
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      }, { idempotencyKey: `store_order_${placed.order}`, ...on })
      if (session.amount_total !== placed.total_cents) {
        await stripe.checkout.sessions.expire(session.id, undefined, on).catch(() => undefined)
        await admin.rpc("store_order_card_expired", { p_order: placed.order })
        return failed("The card total didn't match the order. Nothing was charged; please try again.", 500)
      }
      await admin.rpc("store_order_card_session", { p_order: placed.order, p_session: session.id })
      return { ok: true, url: session.url! }
    } catch (err) {
      await admin.rpc("store_order_card_expired", { p_order: placed.order })
      return failed(`Card payment isn't available right now (${err instanceof Error ? err.message : "Stripe error"}). Nothing was charged.`)
    }
  },
  async refund(orderId, amountCents) {
    const admin = createAdminClient()
    const { data: o } = await admin.from("store_orders").select("stripe_payment_intent, charge_route, stripe_account").eq("id", orderId).maybeSingle()
    if (!o?.stripe_payment_intent) return { ok: false, reason: "No Stripe payment is recorded for this order." }
    try {
      // A direct charge (migration 220) is refunded on the store's own account, and MAJH's fee goes back with it.
      const direct = o.charge_route === "direct" && o.stripe_account
      const refund = await stripe.refunds.create({
        payment_intent: o.stripe_payment_intent, amount: amountCents, metadata: { type: "store_order", order_id: orderId },
        ...(direct ? { refund_application_fee: true } : {}),
      }, { idempotencyKey: `store_refund_${orderId}`, ...(direct ? { stripeAccount: o.stripe_account! } : {}) })
      await admin.rpc("store_order_card_refunded", { p_order: orderId, p_refund: refund.id })
      return { ok: true, refundId: refund.id }
    } catch (err) {
      return { ok: false, reason: `Stripe refused the refund: ${err instanceof Error ? err.message : "Stripe error"}` }
    }
  },
}

/* The store's own Square account (migration 253): charged with its token on its location; MAJH's fee rides on the payment as app_fee_money. */
const squareConnect: Adapter = {
  configured: squareConnectConfigured,
  async startCheckout({ placed, origin, user }) {
    const admin = createAdminClient()
    try {
      const { data: t } = await admin.rpc("store_order_square_connect_target", { p_order: placed.order })
      const target = t as { ok: boolean; reason?: string; existing?: boolean; url?: string; number?: string; store_name?: string; access_token?: string; location?: string
        fee_cents?: number; lines?: Array<{ name: string; qty: number; unit_price_cents: number }>; tax_cents?: number; total_cents?: number; jurisdiction?: string | null } | null
      if (!target?.ok) throw new Error(target?.reason ?? "could not start the Square checkout")
      if (target.existing && target.url) return { ok: true, url: target.url }
      if (!target.access_token || !target.location) throw new Error("the store's Square account isn't ready")
      const link = await createConnectPaymentLink({
        token: target.access_token, location: target.location, orderId: placed.order!, number: target.number!,
        storeName: target.store_name ?? placed.store_name ?? "Store", redirectUrl: `${origin}/api/stores/checkout/square-return?order=${placed.order}`,
        buyerEmail: user.email ?? null, lines: target.lines ?? [], taxCents: target.tax_cents ?? 0, jurisdiction: target.jurisdiction ?? null, feeCents: target.fee_cents ?? 0,
      })
      if (link.totalCents != null && link.totalCents !== target.total_cents) {
        await admin.rpc("store_order_card_expired", { p_order: placed.order })
        return failed("The card total didn't match the order. Nothing was charged; please try again.", 500)
      }
      await admin.rpc("store_order_square_link", { p_order: placed.order, p_link: link.id, p_square_order: link.squareOrderId, p_url: link.url })
      return { ok: true, url: link.url }
    } catch (err) {
      await admin.rpc("store_order_card_expired", { p_order: placed.order })
      return failed(`Card payment isn't available right now (${err instanceof Error ? err.message : "Square error"}). Nothing was charged.`)
    }
  },
  async refund(orderId, amountCents, reason) {
    try {
      const refund = await refundConnectPayment(orderId, amountCents, reason)
      await createAdminClient().rpc("store_order_square_refunded", { p_order: orderId, p_refund: refund.id })
      return { ok: true, refundId: refund.id }
    } catch (err) {
      return { ok: false, reason: `Square refused the refund: ${err instanceof Error ? err.message : "Square error"}` }
    }
  },
}

export const STORE_ADAPTERS: Record<string, Adapter> = { square, square_connect: squareConnect, stripe: stripeAdapter }

/** The adapter that refunds an order, from the route it was charged on. */
export function refundAdapterFor(chargeRoute: string | null): Adapter | null {
  return chargeRoute === "square" ? square : chargeRoute === "square_connect" ? squareConnect : chargeRoute === "platform" || chargeRoute === "direct" ? stripeAdapter : null
}
