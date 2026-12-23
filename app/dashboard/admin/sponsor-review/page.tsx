import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { SponsorReviewQueue, type QueueItem } from "@/components/overlay/sponsor-review"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sponsor review | MAJH" }

/* /dashboard/admin/sponsor-review: platform admins and media moderators review sponsor logos and banners (migration 204). */
export default async function SponsorReviewPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/sponsor-review")
  const { data: allowed } = await supabase.rpc("can_review_sponsor_assets")
  if (allowed !== true) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Moderators only" reason="Sponsor assets are reviewed by platform admins and people with the media moderation permission." backHref="/dashboard" /></div>
  }
  const { data } = await supabase.rpc("sponsor_asset_review_queue")
  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Sponsor review</h1>
        <p className="text-sm text-muted-foreground">Nothing appears on a stream until it is approved here. Check the image, the words and where the link goes. Editing an approved asset sends it back here.</p>
      </div>
      <SponsorReviewQueue items={(data as QueueItem[] | null) ?? []} />
    </div>
  )
}
