import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { TournamentReviewView } from "@/components/tournaments/tournament-review-view"

export const dynamic = "force-dynamic"
export const metadata = { title: "Tournament review" }

/* The public review (D-040): counts, timings and broadcast figures. Nothing personal, nothing financial. */
export default async function PublicTournamentReviewPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params
  const supabase = await createClient()
  const { data: tournament } = await supabase.from("tournaments").select("id, name, slug").eq("slug", slug).maybeSingle()
  if (!tournament) notFound()
  const { data } = await supabase.rpc("tournament_review", { p_tournament: tournament.id, p_audience: "public" })
  if (!data?.ok) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-10">
        <p>The review is published when the tournament is complete.</p>
      </div>
    )
  }
  return (
    <div className="container mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <Link href={`/esports/tournaments/${slug}`} className="text-sm text-muted-foreground hover:text-primary">
          ← {tournament.name}
        </Link>
        <h1 className="text-3xl font-bold">{tournament.name}: event review</h1>
      </div>
      <TournamentReviewView data={data} />
    </div>
  )
}
