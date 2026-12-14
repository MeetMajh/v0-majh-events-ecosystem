"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, AlertTriangle, Loader2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import type { RoundCheck } from "@/lib/tournament-controller-actions"

/* The current round's gate, live: what's still open before it can close (D-039). */
export function RoundStatusCard({ tournamentId, canClose }: { tournamentId: string; canClose: boolean }) {
  const supabase = useMemo(() => createClient(), [])
  const [check, setCheck] = useState<RoundCheck | null | "none">(null)

  const load = useCallback(async () => {
    const { data: round } = await supabase
      .from("tournament_rounds")
      .select("id, status")
      .eq("tournament_id", tournamentId)
      .order("round_number", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!round) return setCheck("none")
    const { data } = await supabase.rpc("tournament_round_check", { p_round: round.id })
    setCheck((data as RoundCheck) ?? "none")
  }, [supabase, tournamentId])

  useEffect(() => {
    void load()
    const ch = supabase
      .channel(`round-check:${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_matches", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_issues", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .subscribe()
    const t = setInterval(() => void load(), 20000)
    return () => {
      clearInterval(t)
      void supabase.removeChannel(ch)
    }
  }, [supabase, tournamentId, load])

  if (check === null) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (check === "none") return <p className="text-sm text-muted-foreground">No rounds yet.</p>
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <p className="flex items-center gap-2 font-semibold">
        {check.ready ? <CheckCircle2 className="h-5 w-5 text-green-500" /> : <AlertTriangle className="h-5 w-5 text-amber-500" />}
        Round {check.round}: {check.ready ? "ready to close" : `${check.open_items.reduce((n, g) => n + g.count, 0)} open item(s)`}
      </p>
      {check.open_items.map((g) => (
        <div key={g.kind} className="text-sm">
          <span className="font-medium">{g.label}</span> ({g.count})
        </div>
      ))}
      {canClose && (
        <Button asChild size="sm" variant="outline">
          <a href={`/dashboard/tournaments/${tournamentId}`}>Open the controller to close the round</a>
        </Button>
      )}
    </div>
  )
}
