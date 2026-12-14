import { Suspense } from "react"
import { StaffPortal } from "@/components/staff/staff-portal"

export const dynamic = "force-dynamic"
export const metadata = { title: "Staff portal" }

/* Organizers, TOs and moderators: the tournaments you staff, their tickets, rounds and reviews (D-040, migration 146). */
export default function StaffPage() {
  return (
    <div className="space-y-6 p-4 md:p-8">
      <div>
        <h1 className="text-3xl font-bold">Staff portal</h1>
        <p className="text-muted-foreground">Tickets, rounds and reviews for the tournaments you organize or staff.</p>
      </div>
      <Suspense>
        <StaffPortal />
      </Suspense>
    </div>
  )
}
