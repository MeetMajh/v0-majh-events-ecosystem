import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { confirmMembershipCheckout } from "@/lib/square"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/membership/checkout/square-return?checkout=<id> (migration 261): where Square sends a member after paying. Asks Square and records
  the membership only if Square says COMPLETED for exactly the total; the 5-minute sweep (/api/cron/square-orders) does the same for anyone who
  never comes back. Back to the member's card either way.
*/
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("checkout") ?? ""
  const base = siteUrl()
  const back = `${base}/dashboard/membership`
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.redirect(back)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent("/dashboard/membership")}`)
  const { data } = await createAdminClient().rpc("membership_checkout_for_return", { p_checkout: id })
  const c = data as { id: string; user_id: string; status: string; square_order_id: string | null } | null
  if (!c || c.user_id !== user.id) return NextResponse.redirect(back)
  if (c.status === "paid") return NextResponse.redirect(`${back}?paid=1`)
  if (c.square_order_id) {
    try {
      const r = await confirmMembershipCheckout(c.id, c.square_order_id)
      if (r.ok) return NextResponse.redirect(`${back}?paid=1`)
    } catch { /* the sweep will try again */ }
  }
  return NextResponse.redirect(`${back}?pending=1`)
}
