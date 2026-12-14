import { AccessNotice } from "@/components/access-notice"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { TournamentReviewView } from "@/components/tournaments/tournament-review-view"
import { PrintButton } from "@/components/tournaments/print-button"

export const dynamic = "force-dynamic"
export const metadata = { title: "Tournament review" }

/*
  The organizer's review (D-040): the public summary, and the sensitive internal version (organizers and TOs).
  Saved copies are kept when results are finalized; this page shows the live version.
*/
export default async function TournamentReviewPage(props: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ view?: string }>
}) {
  const { id } = await props.params
  const { view } = await props.searchParams
  const supabase = await createClient()
  const { data: tournament } = await supabase.from("tournaments").select("id, name, slug, status").eq("id", id).maybeSingle()
  if (!tournament) return <AccessNotice title="Review not available" reason="This tournament doesn't exist, or its review isn't shared with your account." backHref="/dashboard/staff" backLabel="Back to staff portal" />

  const audience = view === "public" ? "public" : "internal"
  const { data, error } = await supabase.rpc("tournament_review", { p_tournament: id, p_audience: audience })
  if (error || !data?.ok) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <p>{error ? "Only the organizer and TOs can see this review." : "The review is available once the tournament has started."}</p>
      </div>
    )
  }
  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <Link href={`/dashboard/tournaments/${id}`} className="text-sm text-muted-foreground hover:text-primary">
            ← Back to the tournament
          </Link>
          <h1 className="text-3xl font-bold">{tournament.name}: review</h1>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/dashboard/tournaments/${id}/review?view=internal`}
            className={`rounded-md border px-3 py-1.5 text-sm ${audience === "internal" ? "border-destructive text-destructive" : ""}`}
          >
            Sensitive (internal)
          </Link>
          <Link
            href={`/dashboard/tournaments/${id}/review?view=public`}
            className={`rounded-md border px-3 py-1.5 text-sm ${audience === "public" ? "border-primary text-primary" : ""}`}
          >
            Public
          </Link>
          <PrintButton />
        </div>
      </div>
      <h1 className="hidden text-2xl font-bold print:block">{tournament.name}: review</h1>
      <TournamentReviewView data={data} />
    </div>
  )
}
