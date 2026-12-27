import { NextResponse } from "next/server"
import type Stripe from "stripe"
import { getStripe } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/server"
import { confirmStoreOrderSession, syncStoreAccount } from "@/lib/stores/payments"

export const dynamic = "force-dynamic"

/*
  POST /api/stripe/connect-webhook (migration 220): events from stores' OWN Stripe accounts ("Events on Connected accounts"
  in Stripe; its signing secret is STRIPE_CONNECT_WEBHOOK_SECRET in Vercel, separate from the platform webhook's).
  - checkout.session.completed / async_payment_succeeded for a store order: confirmed with Stripe and marked paid, only if it
    came from the account the order was charged on (the database refuses any other account).
  - checkout.session.expired: the order is released.
  - account.updated: the account's status (can it take payments yet) is saved.
  The buyer's return page confirms orders too, so a late or missing webhook never leaves an order unpaid.
*/
export async function POST(req: Request) {
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: "STRIPE_CONNECT_WEBHOOK_SECRET is not set" }, { status: 503 })
  const signature = req.headers.get("stripe-signature")
  if (!signature) return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 })
  const body = await req.text()
  let event: Stripe.Event
  try {
    event = getStripe().webhooks.constructEvent(body, signature, secret)
  } catch {
    return NextResponse.json({ error: "Webhook signature verification failed" }, { status: 400 })
  }
  const account = event.account ?? null

  try {
    if ((event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") && account) {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.metadata?.type === "store_order" && session.metadata.order_id) {
        const r = await confirmStoreOrderSession(session.metadata.order_id, session.id, account)
        if (!r.ok && r.reason !== "not_paid") console.error("[Connect webhook] store order not marked paid:", r.reason, session.metadata.order_id)
      }
    } else if (event.type === "checkout.session.expired" && account) {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.metadata?.type === "store_order" && session.metadata.order_id) {
        const admin = createAdminClient()
        const { data: o } = await admin.from("store_orders").select("stripe_account").eq("id", session.metadata.order_id).maybeSingle()
        if (o?.stripe_account === account) await admin.rpc("store_order_card_expired", { p_order: session.metadata.order_id })
      }
    } else if (event.type === "account.updated") {
      const a = event.data.object as Stripe.Account
      await syncStoreAccount(a.id)
    }
  } catch (err) {
    console.error("[Connect webhook]", event.type, err)
    return NextResponse.json({ error: "handler failed" }, { status: 500 })
  }
  return NextResponse.json({ received: true })
}
