"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Flash, SponsorsCard, useFlash } from "@/components/overlay/board-controller"
import { OpenBoardButton } from "@/components/overlay/open-board-button"

type MatchRow = { id: string; table_number: number | null; is_bye: boolean; label: string }

/*
  On the production desk: a lower-third board for the feature match or any match of the round (migration 203), and the
  tournament's own sponsors, which show on every board of this tournament's matches (204).
*/
export function TournamentOverlayCard({ tournamentId, featureMatchId, matches }: { tournamentId: string; featureMatchId: string | null; matches: MatchRow[] }) {
  const flash = useFlash()
  const playable = matches.filter((m) => !m.is_bye)
  const feature = playable.find((m) => m.id === featureMatchId)
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Lower thirds</CardTitle>
          <CardDescription>Live player bars with life totals for a match on stream. The players and your TOs can update them from their phones.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {feature ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
              <span><b>Feature match</b>{feature.table_number ? ` · table ${feature.table_number}` : ""}: {feature.label}</span>
              <OpenBoardButton kind="tournament_match" refId={feature.id} label="Open board" variant="default" />
            </div>
          ) : <p className="text-muted-foreground">No feature match is set. Pick one on the broadcast card, or open a board for any match below.</p>}
          {playable.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Other matches this round ({playable.length})</summary>
              <div className="mt-2 space-y-1">
                {playable.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
                    <span className="truncate">{m.table_number ? `Table ${m.table_number}: ` : ""}{m.label}</span>
                    <OpenBoardButton kind="tournament_match" refId={m.id} label="Board" />
                  </div>
                ))}
              </div>
            </details>
          )}
        </CardContent>
      </Card>
      <Flash msg={flash.msg} />
      <SponsorsCard kind="tournament" refId={tournamentId} flash={flash} />
    </div>
  )
}
