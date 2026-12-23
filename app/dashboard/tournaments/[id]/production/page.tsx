import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { ProductionDesk } from "@/components/tournaments/production-desk"
import { TournamentOverlayCard } from "@/components/overlay/tournament-overlay-card"
import { getCurrentRound } from "@/lib/tournament-controller-actions"

export const dynamic = "force-dynamic"
export const metadata = { title: "Production desk | MAJH Events" }

export default async function ProductionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: id })
  const { data: t } = await supabase.from("tournaments").select("id, name, slug").eq("id", id).maybeSingle()
  if (!t || can !== true) {
    return <AccessNotice title="You can't produce this broadcast" reason="Only this tournament's organizer, its TOs and platform admins run its broadcast." backHref="/dashboard/staff" backLabel="Staff portal" />
  }
  const round = await getCurrentRound(id).catch(() => null)
  const matches = ((round?.matches ?? []) as any[]).map((m: any) => ({ id: m.id, table_number: m.table_number, is_bye: m.is_bye, player1: m.player1, player2: m.player2 }))
  const { data: bstate } = await supabase.from("tournament_broadcast_state").select("feature_match_id").eq("tournament_id", id).maybeSingle()
  return (
    <div className="space-y-4 p-4 md:p-8">
      <Button asChild variant="ghost" size="sm"><Link href={`/dashboard/tournaments/${id}`}><ArrowLeft className="mr-2 h-4 w-4" />{t.name}</Link></Button>
      <h1 className="text-2xl font-bold">Production desk</h1>
      <ProductionDesk tournamentId={id} tournamentSlug={t.slug} roundId={round?.id ?? null} matches={matches} />
      <TournamentOverlayCard tournamentId={id} featureMatchId={(bstate?.feature_match_id as string | null) ?? null}
        matches={matches.map((m) => ({ id: m.id, table_number: m.table_number, is_bye: m.is_bye,
          label: `${m.player1?.display_name ?? "?"} vs ${m.player2?.display_name ?? "?"}` }))} />
    </div>
  )
}
