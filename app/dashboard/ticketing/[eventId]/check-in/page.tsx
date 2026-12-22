import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { CheckInScanner } from "@/components/ticketing/check-in-scanner"

export const dynamic = "force-dynamic"
export const metadata = { title: "Gate | MAJH Ticketing" }

/*
  The gate for one event (migration 193). Open to the business's members and to the event's own staff (event_staff: gate,
  volunteer, security, manager), decided by public.event_stats, which refuses anyone else.
*/
export default async function CheckInPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=/dashboard/ticketing/${eventId}/check-in`)
  const { data: stats } = await supabase.rpc("event_stats", { p_event: eventId })
  if (!(stats as { ok?: boolean } | null)?.ok) {
    return (
      <div className="p-6">
        <AccessNotice title="Gate" reason="You're not on the staff for this event. The event's managers add gate staff under Passes and staff." backHref="/dashboard/ticketing" backLabel="Back to ticketing" />
      </div>
    )
  }
  const { data: event } = await createAdminClient().from("events").select("id, name, starts_at, status, zones").eq("id", eventId).maybeSingle()
  if (!event) return <div className="p-6"><AccessNotice title="Event not found" reason="This event was deleted." backHref="/dashboard/ticketing" backLabel="Back to ticketing" /></div>
  return (
    <div className="container max-w-3xl py-6">
      <CheckInScanner event={event} stats={stats} />
    </div>
  )
}
