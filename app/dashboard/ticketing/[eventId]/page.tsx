import { AccessNotice } from "@/components/access-notice"
import { one } from "@/lib/supabase/one"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { activeBusiness } from "@/lib/business"
import { redirect, notFound } from "next/navigation"
import { EventDetailView } from "@/components/ticketing/event-detail-view"

export async function generateMetadata({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()
  
  const { data: event } = await supabase
    .from("events")
    .select("name")
    .eq("id", eventId)
    .single()

  return {
    title: event ? `${event.name} | MAJH Ticketing` : "Event | MAJH Ticketing",
  }
}

export default async function EventDetailPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login")

  // Get user's tenant
  const _business = await activeBusiness(supabase)
  // core.memberships via my_businesses() (lib/business.ts); never .single() on tenant_memberships.
  const membership = _business?.platformTenantId ? { tenant_id: _business.platformTenantId, role: _business.role } : null

  if (!membership) {
    return <AccessNotice title="Ticketing needs a business" reason="Ticketed events belong to a business, and your account isn't a member of one. Ask a business owner to invite you." backHref="/dashboard" />
  }

  // Get event with details
  const { data: event, error } = await supabase
    .from("events")
    .select(`
      *,
      ticket_types (
        id,
        name,
        description,
        price_cents,
        compare_at_price_cents,
        quantity_total,
        quantity_sold,
        quantity_reserved,
        min_per_order,
        max_per_order,
        sales_start_at,
        sales_end_at,
        visibility,
        sort_order,
        created_at
      )
    `)
    .eq("id", eventId)
    .eq("tenant_id", membership.tenant_id)
    .single()

  if (error || !event) {
    return <AccessNotice title="Event not found" reason="This event was deleted, or it belongs to a business you're not a member of." backHref="/dashboard/ticketing" backLabel="Back to ticketing" />
  }

  // Get event stats
  // event_stats decides who may see the numbers; revenue and orders only for those who run the event (migration 193)
  const { data: gate } = await supabase.rpc("event_stats", { p_event: eventId })
  const g = gate as { ok?: boolean; revenue_cents?: number | null } | null
  const { data: stats } = g?.ok && g.revenue_cents !== null && g.revenue_cents !== undefined
    ? await createAdminClient().rpc("get_event_stats", { p_event_id: eventId })
    : { data: g?.ok ? gate : null }

  // Get recent orders
  const { data: recentOrders } = await supabase
    .from("ticket_orders")
    .select(`
      id,
      order_number,
      email,
      first_name,
      last_name,
      status,
      total_cents,
      paid_at,
      created_at
    `)
    .eq("event_id", eventId)
    .order("created_at", { ascending: false })
    .limit(10)

  // Get check-in activity
  const { data: checkIns } = await supabase
    .from("ticket_check_ins")
    .select(`
      id,
      action,
      created_at,
      ticket:tickets (
        ticket_number,
        attendee_first_name,
        attendee_last_name
      )
    `)
    .eq("event_id", eventId)
    .order("created_at", { ascending: false })
    .limit(20)

  return (
    <div className="container max-w-7xl py-8">
      <EventDetailView
        event={event}
        stats={stats}
        recentOrders={recentOrders || []}
        checkIns={(checkIns || []).map((c) => ({ ...c, ticket: one(c.ticket) }))}
        tenantId={membership.tenant_id}
        userRole={membership.role}
      />
    </div>
  )
}
