import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { RecorderAdmin } from "@/components/admin/recorder-admin"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "MAJH Recorder | MAJH" }

/* /dashboard/admin/recorder: MAJH's own capture workers and their jobs (recorder_overview, migration 236). */
export default async function RecorderPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/recorder")
  const { data } = await supabase.rpc("recorder_overview")
  if (!(data as { ok?: boolean } | null)?.ok) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="MAJH Recorder is run by MAJH platform admins." backHref="/dashboard" /></div>
  }
  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">MAJH Recorder</h1>
        <p className="text-sm text-muted-foreground">
          MAJH&apos;s own recorder: a small program in Docker on any computer that is switched on. While one is online, &quot;Go live&quot; sends tournament
          broadcasts through it to YouTube, Twitch and the rest, MAJH viewers watch in the app, and the replay is kept in MAJH&apos;s storage. When none is
          online, everything carries on as before through LiveKit. Nothing waits for it.
        </p>
      </div>
      <RecorderAdmin initial={data as never} />
    </div>
  )
}
