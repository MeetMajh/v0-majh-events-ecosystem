import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { AccessNotice } from "@/components/access-notice"
import { EditEventForm } from "@/components/ticketing/edit-event-form"

export const metadata = { title: "Edit event | MAJH Ticketing" }

/* "Edit" on a ticketed event (events-manager and the event page link here). The events table's
   own policies decide who may save; anyone else is told why instead of a 404. */
export default async function EditEventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(`/dashboard/ticketing/${eventId}/edit`)}`)

  const { data: event } = await supabase
    .from("events")
    .select("id, name, description, location_name, location_city, starts_at, ends_at, capacity, is_online, online_url, status, visibility")
    .eq("id", eventId)
    .maybeSingle()

  if (!event) {
    return (
      <AccessNotice
        title="You can't edit this event"
        reason="It doesn't exist, or it belongs to a business you're not a member of. Ask the event's organizer to add you to their business."
        backHref="/dashboard/ticketing"
        backLabel="Back to ticketing"
      />
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Button asChild variant="ghost" size="sm">
        <Link href={`/dashboard/ticketing/${event.id}`}><ArrowLeft className="mr-2 h-4 w-4" />{event.name}</Link>
      </Button>
      <EditEventForm event={event} />
    </div>
  )
}
