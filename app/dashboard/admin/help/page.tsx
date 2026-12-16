import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { HelpEditor } from "@/components/help/help-editor"

export const dynamic = "force-dynamic"
export const metadata = { title: "Edit help and FAQ" }

/*
  /dashboard/admin/help: add, edit, order, publish, unpublish and delete the answers on /help (public.help_articles,
  migration 184). Open to holders of the manage_help capability (platform owners and admins by default). Saves go
  straight to the table; its policies check the capability on every write.
*/
export default async function HelpAdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=${encodeURIComponent("/dashboard/admin/help")}`)
  const { data: canEdit } = await supabase.rpc("has_admin_capability", { p_capability: "manage_help" })
  if (canEdit !== true) {
    return (
      <div className="p-6">
        <AccessNotice title="Editing help needs permission" reason="Only people with the Manage help and FAQ capability can change the FAQ. A platform admin can grant it."
          backHref="/help" backLabel="Read the FAQ" />
      </div>
    )
  }
  const { data: articles } = await supabase.from("help_articles")
    .select("id, slug, category, question, answer, sort_order, published, updated_at").order("category").order("sort_order").order("question")
  return <HelpEditor initial={articles ?? []} />
}
