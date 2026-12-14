import { AccessNotice } from "@/components/access-notice"
import { createClient } from "@/lib/supabase/server"
import { redirect, notFound } from "next/navigation"
import { CheckInScanner } from "@/components/ticketing/check-in-scanner"

export async function generateMetadata({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()
  
  const { data: event } = await supabase
    .from("events")
    .select("name")
    .eq("id", eventId)
    .single()

  return {
    title: event ? `Check-In: ${event.name}` : "Check-In | MAJH Ticketing",
  }
}

export default async function CheckInPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login")

  // Get user's tenant
  const { data: membership } = await supabase
    .from("tenant_memberships")
    .select("tenant_id, role")
    .eq("user_id", user.id)
    .single()

  if (!membership) {
    return <AccessNotice title="Ticketing needs a business" reason="Ticketed events belong to a business, and your account isn't a member of one. Ask a business owner to invite you." backHref="/dashboard" />
  }

  // Get event
  const { data: event, error } = await supabase
    .from("events")
    .select("id, name, starts_at, status")
    .eq("id", eventId)
    .eq("tenant_id", membership.tenant_id)
    .single()

  if (error || !event) {
    return <AccessNotice title="Event not found" reason="This event was deleted, or it belongs to a business you're not a member of." backHref="/dashboard/ticketing" backLabel="Back to ticketing" />
  }

  // Get event stats
  const { data: stats } = await supabase.rpc("get_event_stats", { p_event_id: eventId })

  return (
    <div className="container max-w-4xl py-8">
      <CheckInScanner
        event={event}
        stats={stats}
        userId={user.id}
      />
    </div>
  )
}
