import { SiteDirectory } from "@/components/site/site-directory"
import { loadDirectory, visibleDirectory } from "@/lib/site-directory"

export const dynamic = "force-dynamic"
export const metadata = { title: "Everything on MAJH | MAJH EVENTS", description: "Every page on MAJH Events, by section, each looked after by a Guardian." }

/* /explore: every page MAJH serves, by section (migration 239). Nothing disappears: archived pages stay listed and open. */
export default async function ExplorePage({ searchParams }: { searchParams: Promise<{ q?: string; section?: string }> }) {
  const { q, section } = await searchParams
  const d = await loadDirectory()
  const sections = visibleDirectory(d)
  const count = sections.reduce((n, s) => n + s.pages.length + s.archived.length, 0)
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-8">
      <div>
        <h1 className="text-3xl font-bold">Everything on MAJH</h1>
        <p className="mt-1 text-muted-foreground">
          {count} places, by section. Each section is looked after by a Guardian. Pages marked &quot;Sign in&quot; open after you sign in;
          pages for one tournament, store or video open from their lists.
        </p>
      </div>
      <SiteDirectory sections={sections} initialQuery={q ?? ""} initialSection={section ?? null} />
    </div>
  )
}
