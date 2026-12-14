"use client"

import { useCallback, useEffect, useState } from "react"
import { Crown, Loader2, UserMinus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  Swiss into top cut (migrations 162-163). The cut size is automatic from core.top_cut_rules (by game and
  the players in Swiss round 1) unless the organizer picks one. "Start top cut" seeds a single-elimination
  bracket from the final Swiss standings and marks everyone else eliminated; until the first top-cut round
  starts, a qualifier who drops is replaced by the next-best player. Rounds advance by themselves.
*/

type Preview = {
  round1_players: number; setting: string; cut_size: number; swiss_open_rounds: number; top_cut_started: boolean
  standings: { player_id: string; standing: number | null; points: number; name: string; dropped: boolean }[]
}

const REASONS: Record<string, string> = {
  organizer_or_to_only: "Only this tournament's organizer or TOs can do this.",
  swiss_round_open: "Close every Swiss round first (the round check must pass).",
  no_cut_for_this_field: "This field is too small for a cut at that size.",
  not_enough_active_players: "Not enough active players for that cut.",
  top_cut_already_started: "The top cut has already started.",
  top_cut_already_playing: "The first top-cut round has started, so seats can't change now.",
  no_alternate_available: "There is no eligible player left to bring in.",
  no_swiss_phase: "This tournament has no Swiss phase.",
}

export function TopCutCard({ tournamentId }: { tournamentId: string }) {
  const supabase = createClient()
  const { toast } = useToast()
  const [p, setP] = useState<Preview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [qualified, setQualified] = useState<string[]>([])

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("tournament_top_cut_preview", { p_tournament: tournamentId })
    setP(data as Preview)
    // who is seated in the bracket right now
    const { data: ph } = await supabase.from("tournament_phases").select("id").eq("tournament_id", tournamentId).eq("phase_type", "single_elimination").maybeSingle()
    if (ph) {
      const { data: rounds } = await supabase.from("tournament_rounds").select("id").eq("phase_id", ph.id).order("round_number").limit(1)
      const { data: ms } = rounds?.[0] ? await supabase.from("tournament_matches").select("player1_id, player2_id").eq("round_id", rounds[0].id) : { data: [] }
      setQualified((ms ?? []).flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean) as string[])
    } else setQualified([])
  }, [supabase, tournamentId])
  useEffect(() => { load() }, [load])

  const run = async (key: string, fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(key)
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(null)
    const res = data as { ok?: boolean; reason?: string } | null
    if (error || res?.ok === false) { toast({ title: "Not done", description: REASONS[res?.reason ?? ""] || error?.message || res?.reason, variant: "destructive" }); return }
    toast({ title: done }); load()
  }

  if (!p) return null
  const cutLabel = p.cut_size ? `Top ${p.cut_size}` : "No cut"
  return (
    <Card className="m-6 mb-0">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Crown className="h-4 w-4" />Top cut</CardTitle>
        <CardDescription>
          {p.round1_players} players in round 1 · {p.setting === "automatic" ? `automatic: ${cutLabel}` : `set to ${cutLabel}`}
          {p.swiss_open_rounds > 0 && ` · ${p.swiss_open_rounds} Swiss round(s) still open`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!p.top_cut_started ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={p.setting} onValueChange={(v) => run("size", "tournament_set_top_cut", { p_tournament: tournamentId, p_size: v === "automatic" ? null : Number(v) }, "Top cut size saved")}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="automatic">Automatic (by player count)</SelectItem>
                <SelectItem value="0">No cut</SelectItem>
                <SelectItem value="2">Top 2</SelectItem>
                <SelectItem value="4">Top 4</SelectItem>
                <SelectItem value="8">Top 8</SelectItem>
              </SelectContent>
            </Select>
            <Button disabled={!!busy || p.cut_size === 0 || p.swiss_open_rounds > 0}
              onClick={() => run("start", "tournament_start_top_cut", { p_tournament: tournamentId, p_cut_size: null }, `${cutLabel} started`)}>
              {busy === "start" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Start {cutLabel.toLowerCase()}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            The bracket is running. Before its first round starts, if a qualifier can&apos;t play, bring in the next player.
          </p>
        )}
        <div className="divide-y rounded-md border text-sm">
          {p.standings.slice(0, Math.max(p.cut_size + 2, 6)).map((s) => {
            const inCut = qualified.includes(s.player_id)
            return (
              <div key={s.player_id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>{s.standing}. {s.name} <span className="text-muted-foreground">· {s.points} pts</span></span>
                <span className="flex items-center gap-2">
                  {s.dropped && <Badge variant="outline">Dropped</Badge>}
                  {p.top_cut_started && inCut && <Badge>In the cut</Badge>}
                  {!p.top_cut_started && s.standing !== null && s.standing <= p.cut_size && !s.dropped && <Badge variant="secondary">Qualifies</Badge>}
                  {p.top_cut_started && inCut && (
                    <Button size="sm" variant="outline" disabled={!!busy}
                      onClick={() => run(s.player_id, "tournament_top_cut_replace", { p_tournament: tournamentId, p_out: s.player_id, p_reason: "dropped before top cut" }, "Next player brought in")}>
                      <UserMinus className="mr-1 h-3.5 w-3.5" />Dropped: bring in next
                    </Button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
