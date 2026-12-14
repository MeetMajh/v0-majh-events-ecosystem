"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { recordText, type SparHistory } from "@/lib/play/types"

/* /play/history: my_spar_history() (migration 141). Records count agreed results only. */
export function HistoryClient() {
  const supabase = useMemo(() => createClient(), [])
  const [h, setH] = useState<SparHistory | null>(null)

  useEffect(() => {
    supabase.rpc("my_spar_history", { p_limit: 100 }).then(({ data }) => setH((data as SparHistory | null) ?? { signed_in: false }))
  }, [supabase])

  if (!h) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (!h.signed_in) {
    return (
      <Button asChild>
        <Link href="/auth/login?next=/play/history">Sign in to see your record</Link>
      </Button>
    )
  }
  const t = h.totals ?? { played: 0, wins: 0, losses: 0, draws: 0, disputed: 0 }
  if (t.played === 0 && !h.recent?.length) {
    return (
      <div className="space-y-3 rounded-lg border p-5">
        <p>No matches yet.</p>
        <Button asChild>
          <Link href="/play">Find a match</Link>
        </Button>
      </div>
    )
  }
  const pct = t.played ? Math.round((t.wins / t.played) * 100) : 0

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Played", t.played],
          ["Record", recordText(t)],
          ["Win rate", `${pct}%`],
          ["Disputed", t.disputed],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-lg border p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-2xl font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>

      {(h.by_game?.length ?? 0) > 1 && (
        <section className="space-y-2">
          <h2 className="font-semibold">By game</h2>
          <div className="flex flex-wrap gap-2">
            {h.by_game!.map((g) => (
              <Badge key={g.slug} variant="secondary" className="text-sm">
                {g.name}: {recordText(g)}
              </Badge>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Head to head</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th className="p-3 font-medium">Opponent</th>
                <th className="p-3 font-medium">Played</th>
                <th className="p-3 font-medium">Record (W-L-D)</th>
                <th className="p-3 font-medium">Last played</th>
              </tr>
            </thead>
            <tbody>
              {h.head_to_head!.map((o) => (
                <tr key={o.opponent_id} className="border-b last:border-0">
                  <td className="p-3">
                    <div className="font-medium">{o.name}</div>
                    {o.handle && o.handle !== o.name && <div className="font-mono text-xs text-muted-foreground">{o.handle}</div>}
                    {o.blocked && <Badge variant="outline" className="mt-1">Blocked</Badge>}
                  </td>
                  <td className="p-3 tabular-nums">{o.played}</td>
                  <td className="p-3 tabular-nums">{recordText(o)}</td>
                  <td className="p-3 text-muted-foreground">{new Date(o.last_played).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Recent matches</h2>
        <ul className="divide-y rounded-lg border">
          {h.recent!.map((m) => (
            <li key={m.room_id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <div>
                <span className="font-medium">vs {m.opponent_name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {m.game_name}
                  {m.format_label ? ` · ${m.format_label}` : ""} · {new Date(m.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={m.result === "win" ? "default" : "outline"}>
                  {m.result === "win" ? "Win" : m.result === "loss" ? "Loss" : m.result === "draw" ? "Draw" : m.status === "disputed" ? "Disputed" : "No result"}
                </Badge>
                <Link href={`/play/room/${m.room_id}`} className="text-xs text-muted-foreground underline">
                  Room
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
