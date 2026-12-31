import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { confirmSponsorshipOrder } from "@/lib/square"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/placements/orders/square-return?order=<id> (migration 245): where Square sends a sponsor after paying. Asks Square and marks
  the order paid only if Square says COMPLETED for exactly the price; the 5-minute sweep (/api/cron/square-orders) does the same for anyone
  who never comes back. Back to the sponsor's page either way.
*/
export async function GET(request: Request) {
  const order = new URL(request.url).searchParams.get("order") ?? ""
  const base = siteUrl()
  if (!/^[0-9a-f-]{36}$/.test(order)) return NextResponse.redirect(`${base}/dashboard/sponsors`)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { data: o } = await createAdminClient().from("placement_orders").select("id, number, sponsor_id, square_order_id").eq("id", order).maybeSingle()
  if (!o) return NextResponse.redirect(`${base}/dashboard/sponsors`)
  const back = `${base}/dashboard/sponsors/${o.sponsor_id}`
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent(`/dashboard/sponsors/${o.sponsor_id}`)}`)
  if (o.square_order_id) {
    try {
      const r = await confirmSponsorshipOrder(o.id, o.square_order_id)
      if (r.ok) return NextResponse.redirect(`${back}?paid=${encodeURIComponent(o.number)}#orders`)
    } catch { /* the sweep will try again */ }
  }
  return NextResponse.redirect(`${back}?pending=${encodeURIComponent(o.number)}#orders`)
}
