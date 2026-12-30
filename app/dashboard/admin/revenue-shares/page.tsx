import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { MonetizationPolicyAdmin, RevenueShareAdmin, type ShareAdmin, type SponsorAdmin } from "@/components/overlay/revenue-share-admin"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Revenue shares | MAJH" }

/* /dashboard/admin/revenue-shares: platform admins set the streamer share policy, personal rates and sponsor classes (209-210). */
export default async function RevenueSharesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/revenue-shares")
  const [{ data: shares }, { data: sponsors }, { data: monetization }] = await Promise.all([supabase.rpc("revenue_share_admin"), supabase.rpc("sponsor_admin_list"), supabase.rpc("monetization_policy_admin")])
  const s = shares as ShareAdmin | null
  const sp = sponsors as SponsorAdmin | null
  if (!s?.ok || !sp?.ok) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="Revenue-share policy and sponsor classes are set by MAJH platform admins." backHref="/dashboard" /></div>
  }
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Revenue shares</h1>
        <p className="text-sm text-muted-foreground">What streamers get of sponsorship and affiliate money MAJH receives on their streams, and which sponsors are MAJH&apos;s own.</p>
      </div>
      {monetization ? <MonetizationPolicyAdmin data={monetization as Parameters<typeof MonetizationPolicyAdmin>[0]["data"]} /> : null}
      <RevenueShareAdmin shares={s} sponsors={sp} />
    </div>
  )
}
