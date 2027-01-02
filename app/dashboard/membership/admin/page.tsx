import { redirect } from "next/navigation"
import Link from "next/link"
import { MembershipAdmin } from "@/components/membership/membership"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Membership programs" }

/*
  /dashboard/membership/admin (migration 258): for a business's owners and admins (and platform admins). Tiers, prices, benefits and tax place;
  the counter desk (find by member number, record an in-person payment, give a membership); members and payments. membership_admin() decides
  which programs each person sees; every change needs a reason and is logged.
*/
export default async function MembershipAdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/membership/admin")
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Membership programs</h1>
        <p className="text-sm text-muted-foreground">Set your tiers, sell memberships at the counter and see who your members are. <Link href="/membership" className="underline">Public page</Link> · <Link href="/help#membership" className="underline">Help</Link></p>
      </div>
      <MembershipAdmin />
    </div>
  )
}
