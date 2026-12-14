import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { activeBusiness } from "@/lib/business"
import { stripe } from "@/lib/stripe"

/* "Manage payment" on Usage & Billing: opens Stripe's billing portal for the business's own Stripe
   customer (subscriptions.stripe_customer_id). Owners and admins only. */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin
  const back = `${origin}/dashboard/financial/usage`
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${origin}/auth/login?next=%2Fdashboard%2Ffinancial%2Fusage`)

  const business = await activeBusiness(supabase)
  if (!business?.platformTenantId || !["owner", "admin"].includes(String(business.role))) {
    return NextResponse.redirect(`${back}?billing=owner_or_admin_only`)
  }
  const { data: sub } = await supabase
    .from("subscriptions")
    .select("stripe_customer_id")
    .eq("tenant_id", business.platformTenantId)
    .not("stripe_customer_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!sub?.stripe_customer_id) return NextResponse.redirect(`${back}?billing=no_card_on_file`)

  const session = await stripe.billingPortal.sessions.create({ customer: sub.stripe_customer_id, return_url: back })
  return NextResponse.redirect(session.url)
}
