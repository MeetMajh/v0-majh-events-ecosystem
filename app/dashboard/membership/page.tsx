import { redirect } from "next/navigation"
import Link from "next/link"
import { MyMembership } from "@/components/membership/membership"
import { BusinessLinks } from "@/components/data/bring-your-data"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "My membership" }

/* /dashboard/membership (migration 258): your member card (number + QR), your memberships, history. Program staff get a link to run theirs. */
export default async function MyMembershipPage({ searchParams }: { searchParams: Promise<{ paid?: string; pending?: string }> }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/membership")
  const { data: admin } = await supabase.rpc("membership_admin")
  const runs = ((admin as { programs?: unknown[] } | null)?.programs ?? []).length > 0
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">My membership</h1>
        <p className="text-sm text-muted-foreground">
          <Link href="/membership" className="underline">All tiers</Link> · <Link href="/help#membership" className="underline">How membership works</Link>
          {runs && <> · <Link href="/dashboard/membership/admin" className="underline">Run your membership program</Link></>}
        </p>
      </div>
      <MyMembership returned={sp.paid ? "paid" : sp.pending ? "pending" : null} />
      <BusinessLinks />
    </div>
  )
}
