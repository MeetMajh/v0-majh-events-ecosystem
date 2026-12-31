import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { confirmSquareOrder } from "@/lib/square"
import { confirmConnectOrder } from "@/lib/square-connect"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/stores/checkout/square-return?order=<id> (migration 225). Where Square sends the buyer after paying on MAJH's Square
  checkout page. It asks Square about the order and its payment and marks the order paid only if Square says COMPLETED for exactly
  the order's total. The sweep (/api/cron/square-orders) does the same for anyone who never comes back. Only the buyer's own order.
*/
export async function GET(request: Request) {
  const url = new URL(request.url)
  const order = url.searchParams.get("order") ?? ""
  const base = siteUrl()
  if (!/^[0-9a-f-]{36}$/.test(order)) return NextResponse.redirect(`${base}/dashboard/my-store`)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent("/dashboard/my-store")}`)
  const { data: o } = await createAdminClient().from("store_orders")
    .select("id, number, buyer_id, charge_route, square_order_id").eq("id", order).maybeSingle()
  if (!o || o.buyer_id !== user.id || !["square", "square_connect"].includes(o.charge_route ?? "") || !o.square_order_id) return NextResponse.redirect(`${base}/dashboard/my-store`)
  try {
    // An order on a store's own Square account (migration 253) is asked about with that store's token.
    const r = o.charge_route === "square_connect" ? await confirmConnectOrder(o.id) : await confirmSquareOrder(o.id, o.square_order_id)
    if (r.ok) return NextResponse.redirect(`${base}/dashboard/my-store?paid=${encodeURIComponent(o.number)}`)
  } catch { /* the sweep will try again */ }
  return NextResponse.redirect(`${base}/dashboard/my-store?pending=${encodeURIComponent(o.number)}`)
}
