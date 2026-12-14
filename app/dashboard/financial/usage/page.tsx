import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { activeBusiness } from "@/lib/business"
import { NoBusiness } from "@/components/business/no-business"
import { UsageBillingDashboard } from "@/components/financial/usage-billing-dashboard"

export const metadata = {
  title: "Usage & Billing | Financial Dashboard | MAJH Events",
  description: "View your plan usage and billing information",
}

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const { billing } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect("/auth/login")

  // Which business: core.memberships via my_businesses() (lib/business.ts). Never .single()
  // on tenant_memberships: two businesses made it fail and none sent people to a 404.
  const business = await activeBusiness(supabase)
  if (!business?.platformTenantId) return <NoBusiness what="usage and billing" />
  const membership = { tenant_id: business.platformTenantId, role: business.role }

  // Get tenant with subscription
  const { data: tenant } = await supabase
    .from("tenants")
    .select(`
      id,
      name,
      subscription_tier,
      max_api_calls_per_month,
      max_events_per_month,
      max_users
    `)
    .eq("id", membership.tenant_id)
    .single()

  // Get current subscription
  const { data: subscription } = await supabase
    .from("subscriptions")
    .select("*")
    .eq("tenant_id", membership.tenant_id)
    .eq("status", "active")
    .maybeSingle()

  // Get pricing plan details
  const { data: plan } = await supabase
    .from("pricing_plans")
    .select("*")
    .eq("slug", tenant?.subscription_tier || "free")
    .single()

  // Every public plan (D-024 tiers) and this business's latest plan request (migration 152)
  const { data: plans } = await supabase
    .from("pricing_plans")
    .select("*")
    .eq("is_public", true)
    .order("display_order")
  const { data: lastRequest } = await supabase
    .from("plan_change_requests")
    .select("id, plan_slug, status, created_at, decision_note")
    .eq("tenant_id", membership.tenant_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  // Get current month usage
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  const { data: usage } = await supabase
    .from("usage_records")
    .select("*")
    .eq("tenant_id", membership.tenant_id)
    .gte("period_start", monthStart)
    .single()

  // Get recent invoices
  const { data: invoices } = await supabase
    .from("invoices")
    .select("*")
    .eq("tenant_id", membership.tenant_id)
    .order("created_at", { ascending: false })
    .limit(5)

  // Get API request count from logs this month
  const { count: apiCallsThisMonth } = await supabase
    .from("api_request_log")
    .select("*", { count: "exact", head: true })
    .eq("tenant_id", membership.tenant_id)
    .gte("created_at", monthStart)

  // Get team member count
  const { count: teamMemberCount } = await supabase
    .from("tenant_memberships")
    .select("*", { count: "exact", head: true })
    .eq("tenant_id", membership.tenant_id)

  // Transform tenant data to match component props
  const tenantForProps = tenant ? {
    id: tenant.id,
    name: tenant.name,
    subscription_tier: tenant.subscription_tier,
    max_api_calls: tenant.max_api_calls_per_month,
    max_events: tenant.max_events_per_month,
    max_users: tenant.max_users,
  } : null

  const BILLING_NOTE: Record<string, string> = {
    owner_or_admin_only: "Only an owner or admin of this business can manage its payment details.",
    no_card_on_file: "This business has no card on file yet. Payment is set up when a paid plan starts.",
  }
  return (
    <>
    {billing && BILLING_NOTE[billing] && (
      <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{BILLING_NOTE[billing]}</div>
    )}
    <UsageBillingDashboard
      plans={plans || []}
      lastRequest={lastRequest}
      canRequest={["owner", "admin"].includes(String(business.role))}
      tenant={tenantForProps}
      subscription={subscription}
      plan={plan}
      usage={{
        api_calls: apiCallsThisMonth || 0,
        events: usage?.events_created || 0,
        users: teamMemberCount || 0,
        storage_bytes: usage?.storage_bytes || 0,
      }}
      invoices={invoices || []}
    />
    </>
  )
}
