"use client"

import { useCallback, useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/* The event-night TV screen (store_event_board). Large type, sorted by table, live through Realtime on tournament_matches. */
type Board = {
  tournament: { name: string; official_label: string }
  store: { name: string } | null
  round: { number: number; status: string } | null
  matches: Array<{ id: string; table: string | null; is_bye: boolean; p1: string | null; p2: string | null; status: string; p1_wins: number | null; p2_wins: number | null; draws: number | null; furniture: string | null }>
}

export function PairingsScreen({ tournamentId, initial }: { tournamentId: string; initial: Board }) {
  const [b, setB] = useState<Board>(initial)
  const [q, setQ] = useState("")
  const load = useCallback(async () => {
    const { data } = await createClient().rpc("store_event_board", { p_tournament: tournamentId })
    if (data) setB(data as Board)
  }, [tournamentId])
  useEffect(() => {
    const sb = createClient()
    const ch = sb.channel(`pairings-${tournamentId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_matches", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_rounds", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .subscribe()
    const t = setInterval(() => void load(), 60000)
    return () => { void sb.removeChannel(ch); clearInterval(t) }
  }, [tournamentId, load])
  const rows = b.matches.filter((m) => !q || `${m.p1 ?? ""} ${m.p2 ?? ""}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="min-h-screen bg-background p-4 md:p-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold md:text-4xl">{b.tournament.name}</h1>
          <p className="text-muted-foreground md:text-xl">{b.store?.name} · {b.round ? `Round ${b.round.number}` : "Waiting for pairings"} · {b.tournament.official_label}</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your name" aria-label="Find your name" className="h-10 w-56 rounded-md border bg-background px-3" />
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {rows.map((m) => (
          <div key={m.id} className={`flex items-center gap-4 rounded-lg border p-3 md:text-xl ${m.status === "confirmed" ? "opacity-50" : ""}`}>
            <span className="w-20 shrink-0 text-center font-mono text-2xl font-bold md:text-3xl">{m.is_bye ? "BYE" : m.table ?? "—"}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate"><span className="text-sm text-muted-foreground">Seat 1 </span>{m.p1 ?? "?"}</p>
              {!m.is_bye && <p className="truncate"><span className="text-sm text-muted-foreground">Seat 2 </span>{m.p2 ?? "?"}</p>}
            </div>
            {m.status === "confirmed" && <span className="text-sm">{m.p1_wins ?? 0}-{m.p2_wins ?? 0}{m.draws ? `-${m.draws}` : ""}</span>}
          </div>
        ))}
      </div>
      {rows.length === 0 && <p className="text-muted-foreground">No pairings yet.</p>}
    </div>
  )
}
