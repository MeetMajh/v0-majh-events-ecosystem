"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/*
  A record of free predictions (migration 252): nothing here is money or points.
  <StreamPredictions> under a watch page's polls: the streamer's recent settled predictions and best predictors.
  <PredictionHistoryCard> for any streamer (the streamer's own view on /dashboard/predictions).
  <MyPredictions> the signed-in viewer's own record.
*/
type History = { streamer: string | null; settled: number; votes: number; called_pct: number | null
  recent: Array<{ id: string; question: string; options: string[]; correct_index: number; resolved_at: string; predicted: number; called: number }>
  best: Array<{ name: string; called: number; made: number; pct: number; you: boolean | null }> }
type Mine = { ok: boolean; made: number; settled: number; called: number; streak: number; best_streak: number
  items: Array<{ question: string; options: string[]; mine: number; correct_index: number | null; status: string; streamer: string | null; at: string }> }

function HistoryBody({ h, compact }: { h: History; compact?: boolean }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {h.settled} prediction{h.settled === 1 ? "" : "s"} settled · {h.votes} predicted{h.called_pct !== null ? ` · viewers called ${h.called_pct}% right` : ""}
      </p>
      <ul className="space-y-1.5">
        {h.recent.map((r) => (
          <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span>{r.question} <span className="text-muted-foreground">→ {r.options[r.correct_index]}</span></span>
            <span className="text-xs text-muted-foreground">{r.called} of {r.predicted} called it</span>
          </li>
        ))}
      </ul>
      {h.best.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Best predictors{compact ? "" : " (3 or more settled)"}</p>
          <ol className="space-y-0.5 text-sm">
            {h.best.slice(0, compact ? 3 : 10).map((b, i) => (
              <li key={i} className={b.you ? "font-semibold" : ""}>{i + 1}. {b.name}{b.you ? " (you)" : ""} · {b.called} of {b.made} ({b.pct}%)</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}

export function StreamPredictions({ kind, id }: { kind: "studio" | "obs"; id: string }) {
  const [h, setH] = useState<History | null>(null)
  useEffect(() => { createClient().rpc("watch_predictions", { p_kind: kind, p_id: id }).then(({ data }) => setH(data as History)) }, [kind, id])
  if (!h || h.settled === 0) return null
  return (
    <section className="mt-4 rounded-lg border p-3" aria-label="Predictions on this stream">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Predictions on this stream · free, just for fun</p>
      <HistoryBody h={h} compact />
    </section>
  )
}

export function PredictionHistoryCard({ ownerId }: { ownerId: string }) {
  const [h, setH] = useState<History | null>(null)
  useEffect(() => { createClient().rpc("prediction_history", { p_owner: ownerId, p_limit: 20 }).then(({ data }) => setH(data as History)) }, [ownerId])
  if (!h) return null
  if (h.settled === 0) return <p className="text-sm text-muted-foreground">No settled predictions on your streams yet. Start one from a board in Lower thirds, then mark the right answer when the game is decided.</p>
  return <HistoryBody h={h} />
}

export function MyPredictions() {
  const [m, setM] = useState<Mine | null>(null)
  useEffect(() => { createClient().rpc("my_predictions").then(({ data }) => setM(data as Mine)) }, [])
  if (!m?.ok) return null
  if (m.made === 0) return <p className="text-sm text-muted-foreground">You haven&apos;t made a prediction yet. When a streamer opens one, it shows on their MAJH watch page.</p>
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        {[["Made", m.made], ["Called right", `${m.called} of ${m.settled}`], ["Current streak", m.streak], ["Best streak", m.best_streak]].map(([l, v]) => (
          <div key={String(l)} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="text-xl font-bold">{v}</p></div>
        ))}
      </div>
      <ul className="space-y-1.5">
        {m.items.map((it, i) => {
          const right = it.status === "resolved" && it.mine === it.correct_index
          return (
            <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span>{it.question} <span className="text-muted-foreground">· you said {it.options[it.mine]}{it.streamer ? ` · ${it.streamer}` : ""}</span></span>
              <span className={`text-xs ${it.status !== "resolved" ? "text-muted-foreground" : right ? "text-green-600" : "text-destructive"}`}>
                {it.status !== "resolved" ? "waiting for the result" : right ? "called it" : `it was ${it.correct_index !== null ? it.options[it.correct_index] : "-"}`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
