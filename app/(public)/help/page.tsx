import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { HelpCenter } from "@/components/help/help-center"

export const dynamic = "force-dynamic"
export const metadata = { title: "Help and FAQ", description: "How to play, stream, join tournaments and more on MAJH." }

/*
  /help: every published question and answer (public.help_articles, migration 184), searchable and grouped by topic.
  Each answer has its own link (/help#<slug>). People who hold manage_help see an Edit button to /dashboard/admin/help.
*/
export default async function HelpPage() {
  const supabase = await createClient()
  const [{ data: articles }, { data: { user } }] = await Promise.all([
    supabase.from("help_articles").select("id, slug, category, question, answer, sort_order, published, updated_at")
      .eq("published", true).order("category").order("sort_order").order("question"),
    supabase.auth.getUser(),
  ])
  const { data: canEdit } = user ? await supabase.rpc("has_admin_capability", { p_capability: "manage_help" }) : { data: false }

  return (
    <div className="container mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-3xl font-bold">Help and FAQ</h1>
          {canEdit === true && (
            <Link href="/dashboard/admin/help" className="shrink-0 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent">Edit the FAQ</Link>
          )}
        </div>
        <p className="text-muted-foreground">How to play, stream, join tournaments, add videos and more. Every step links to the page where you do it.</p>
      </div>
      <HelpCenter articles={(articles ?? []).map((a) => ({ slug: a.slug, category: a.category, question: a.question, answer: a.answer }))} />
      <div className="rounded-lg border p-4 text-sm text-muted-foreground">
        Still stuck? In a tournament, open a ticket from the{" "}
        <Link href="/dashboard/player-controller" className="text-primary underline">Player Controller</Link>. Anything else:{" "}
        <a href="mailto:meetmajh@gmail.com" className="text-primary underline">meetmajh@gmail.com</a>.
      </div>
    </div>
  )
}
