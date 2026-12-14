"use client"

import { useEffect, useState } from "react"

/*
  The bracket on air (public). Top cut: one column per round (quarterfinals -> final). No top cut yet: the latest
  Swiss round's pairings and results. Refreshes every 10 s.
*/

type P = { id: string; name: string; avatar: string | null } | null
type M = { id: string; table: number | null; p1: P; p2: P; p1Wins: number; p2Wins: number; winnerId: string | null; isBye: boolean; done: boolean }
type R = { id: string; number: number; type: string; matches: M[] }
type Data = { tournament: { name: string }; mode: "bracket" | "pairings"; rounds: R[] }

const roundTitle = (r: R, total: number, i: number) => {
  if (r.type === "swiss") return `Round ${r.number} pairings`
  const left = total - i
  return left === 1 ? "Final" : left === 2 ? "Semifinals" : left === 3 ? "Quarterfinals" : `Top cut round ${i + 1}`
}

function Side({ p, wins, won }: { p: P; wins: number; won: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 px-3 py-2 ${won ? "bg-violet-600/40 font-bold" : ""}`}>
      <span className="truncate">{p?.name ?? "TBD"}</span>
      <span className="tabular-nums">{wins}</span>
    </div>
  )
}

export function BracketBoard({ slug, transparent = true }: { slug: string; transparent?: boolean }) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let live = true
    const load = () => fetch(`/api/overlay/tournament/${slug}/bracket`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { if (live) { setData(d); setErr(false) } })
      .catch(() => { if (live) setErr(true) })
    load()
    const i = setInterval(load, 10000)
    return () => { live = false; clearInterval(i) }
  }, [slug])

  if (!data) return <div className="flex h-screen items-center justify-center text-white/60">{err ? "Bracket unavailable" : ""}</div>
  const rounds = data.rounds
  return (
    <div className={`flex min-h-screen flex-col p-10 text-white ${transparent ? "" : "bg-[#05060a]"}`}>
      <h1 className="mb-8 text-center text-4xl font-black tracking-tight">{data.tournament.name}</h1>
      {!rounds.length ? (
        <p className="text-center text-2xl text-white/60">Pairings appear when the first round is made.</p>
      ) : (
        <div className="flex flex-1 items-stretch justify-center gap-10">
          {rounds.map((r, i) => (
            <div key={r.id} className="flex min-w-[320px] max-w-[420px] flex-1 flex-col">
              <p className="mb-4 text-center text-lg font-semibold uppercase tracking-widest text-violet-300">{roundTitle(r, rounds.length, i)}</p>
              <div className={`flex flex-1 flex-col gap-4 ${data.mode === "bracket" ? "justify-around" : ""}`}>
                {r.matches.map((m) => (
                  <div key={m.id} className="overflow-hidden rounded-xl border border-white/15 bg-black/70 text-xl backdrop-blur">
                    {data.mode === "pairings" && m.table != null && <p className="bg-white/10 px-3 py-1 text-xs uppercase tracking-wider text-white/60">Table {m.table}</p>}
                    <Side p={m.p1} wins={m.p1Wins} won={m.done && !!m.winnerId && m.winnerId === m.p1?.id} />
                    {m.isBye ? <p className="px-3 py-2 text-white/50">Bye</p> : <Side p={m.p2} wins={m.p2Wins} won={m.done && !!m.winnerId && m.winnerId === m.p2?.id} />}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
