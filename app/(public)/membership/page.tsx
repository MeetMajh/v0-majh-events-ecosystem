import Link from "next/link"
import { MembershipCatalog } from "@/components/membership/membership"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "Membership",
  description: "One MAJH member number across every venue, event and tournament, with tiers from free General to Platinum.",
}

/* /membership (migration 258): every open membership program and its tiers, read from membership_catalog(). ?program=<key> shows one. */
export default async function MembershipPage({ searchParams }: { searchParams: Promise<{ program?: string }> }) {
  const { program } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">Membership</h1>
        <p className="text-muted-foreground">
          Your MAJH member number follows you to every venue, event and tournament on MAJH: purchases, bookings and results all land on one record.
          General is free. {user ? <Link href="/dashboard/membership" className="underline">See your member card</Link> : <Link href="/auth/login?next=/membership" className="underline">Sign in to join</Link>}.
          {" "}<Link href="/help#membership" className="underline">How membership works</Link>
        </p>
      </div>
      <MembershipCatalog signedIn={!!user} program={program} />
    </div>
  )
}
