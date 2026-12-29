import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { PathwaysAdmin } from "@/components/admin/pathways-admin"
import { loadDirectory } from "@/lib/site-directory"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Pathways | MAJH" }

/* /dashboard/admin/pathways: every page, how people reach it, and its place in the directory (migration 239). Archive, never delete. */
export default async function PathwaysPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/pathways")
  const d = await loadDirectory()
  if (!d.admin) return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="Pathways is run by MAJH platform admins." backHref="/explore" /></div>
  return (
    <div className="mx-auto max-w-6xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Pathways</h1>
        <p className="text-sm text-muted-foreground">
          Every page MAJH serves ({d.pages.length}), read from the code on each deploy, and how people reach it. A page with one way in, or none found in the
          code, is still in the directory at Everything on MAJH, so it can always be reached. Nothing is deleted: archive a page to move it to its
          section&apos;s archive, where it stays open.
        </p>
      </div>
      <PathwaysAdmin pages={d.pages} sections={d.sections.map((s) => ({ key: s.key, label: s.label }))} summary={d.summary} />
    </div>
  )
}
