import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { TicketCard, type MyTicket } from "@/components/ticketing/my-tickets"

export const dynamic = "force-dynamic"
export const metadata = { title: "My tickets" }

/* /dashboard/tickets: event tickets bought by or for this account (migration 193). Show the code at the gate. */
export default async function MyTicketsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/tickets")
  const { data } = await supabase.rpc("my_event_tickets")
  const tickets = (data ?? []) as MyTicket[]
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold">My tickets</h1>
          <p className="text-sm text-muted-foreground">Show the code at the gate. Turn your screen brightness up; staff can also type the ticket number.</p></div>
        <Button asChild variant="outline"><Link href="/events">Find events</Link></Button>
      </div>
      {tickets.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No event tickets on this account. Tickets bought with this account&apos;s email address show up here too.</p>}
      {tickets.map((t) => <TicketCard key={t.id} t={t} />)}
    </div>
  )
}
