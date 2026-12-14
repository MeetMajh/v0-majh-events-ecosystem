import { AccessNotice } from "@/components/access-notice"
import { createClient } from "@/lib/supabase/server"
import { redirect, notFound } from "next/navigation"
import { getClipAnalytics } from "@/lib/clip-analytics-actions"
import { ClipAnalyticsDetail } from "@/components/creator/clip-analytics-detail"

export const metadata = { title: "Clip Analytics | Dashboard" }

export default async function ClipAnalyticsPage({
  params
}: {
  params: Promise<{ clipId: string }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) redirect("/auth/login")

  const { clipId } = await params
  const analytics = await getClipAnalytics(clipId)

  if (!analytics) {
    return <AccessNotice title="No analytics for this clip" reason="Analytics are only shown to the clip's owner, and only for clips that still exist." backHref="/dashboard/creator/clips" backLabel="Back to my clips" />
  }

  return <ClipAnalyticsDetail analytics={analytics} />
}
