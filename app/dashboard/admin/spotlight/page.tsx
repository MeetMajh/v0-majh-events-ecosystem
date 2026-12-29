import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { SpotlightAdmin } from "@/components/admin/spotlight-admin"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Spotlight and Guardian cameos | MAJH" }

/* /dashboard/admin/spotlight (migration 240): what each spotlight earned (views, clicks, reads), switch one on or off, put a theme on
   for chosen dates, and the Guardian cameos on each page. Nothing is deleted: switching off hides. */
export default async function SpotlightAdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/spotlight")
  const to = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)
  const [{ data: report }, { data: cameos }] = await Promise.all([
    supabase.rpc("spotlight_report", { p_from: from, p_to: to }),
    supabase.rpc("guardian_cameos_admin"),
  ])
  if (!report) return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="The spotlight and the Guardians' cameos are run by MAJH platform admins." backHref="/spotlight" /></div>
  return (
    <div className="mx-auto max-w-6xl space-y-3 p-3 sm:p-6">
      <h1 className="text-2xl font-bold">Spotlight and Guardian cameos</h1>
      <p className="text-sm text-muted-foreground">
        Each month has a theme (its Guardian leads the front page); a dated theme overrides the month. A spotlight tied to a feature shows only
        while that feature runs. Numbers are the last 30 days, one per viewer per day.
      </p>
      <SpotlightAdmin report={report} cameos={(cameos ?? []) as never[]} />
    </div>
  )
}
