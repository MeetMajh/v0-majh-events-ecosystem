import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { confirmStoreOrderSession } from "@/lib/stores/payments"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/stores/checkout/return?order=<id>&session=<checkout session> (migration 220)
  Where Stripe sends the buyer after paying. It asks Stripe about the session (on the store's own account for a direct
  charge) and marks the order paid if Stripe says so, so the order never waits on a webhook. The webhooks do the same
  thing; whichever comes first wins and the other is a duplicate. Only the buyer's own order is looked at.
*/
export async function GET(request: Request) {
  const url = new URL(request.url)
  const order = url.searchParams.get("order") ?? ""
  const session = url.searchParams.get("session") ?? ""
  const base = siteUrl()
  if (!/^[0-9a-f-]{36}$/.test(order) || !/^cs_[A-Za-z0-9_]+$/.test(session)) return NextResponse.redirect(`${base}/dashboard/my-store`)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent("/dashboard/my-store")}`)

  const { data: o } = await createAdminClient().from("store_orders")
    .select("id, number, buyer_id, stripe_session_id, stripe_account, charge_route").eq("id", order).maybeSingle()
  if (!o || o.buyer_id !== user.id || o.stripe_session_id !== session) return NextResponse.redirect(`${base}/dashboard/my-store`)

  try {
    const r = await confirmStoreOrderSession(o.id, session, o.charge_route === "direct" ? o.stripe_account : null)
    if (r.ok) return NextResponse.redirect(`${base}/dashboard/my-store?paid=${encodeURIComponent(o.number)}`)
    return NextResponse.redirect(`${base}/dashboard/my-store?pending=${encodeURIComponent(o.number)}`)
  } catch {
    return NextResponse.redirect(`${base}/dashboard/my-store?pending=${encodeURIComponent(o.number)}`)
  }
}
