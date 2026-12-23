"use client"

import { useState } from "react"
import { GuardianDock } from "@/components/guardians/guardian-dock"
import { inZone, money, type Floor } from "@/lib/stores"

/*
  Inside a store's website (the widget). Three tabs: Tonight (events and what's free), Ask (the store's Guardians,
  deterministic, from its deployment row), and links that open MAJH in a new tab for booking, the shelf and sign-in.
*/
type Ev = { id: string; name: string; slug: string; status: string; start: string | null; entry_fee_cents: number | null; max: number | null; game: string | null; players: number; official_label: string }

export function EmbedStore({ floor, events, widgetKey, host }: { floor: Floor; events: Ev[]; widgetKey: string; host: string }) {
  const [tab, setTab] = useState<"tonight" | "ask">("tonight")
  const s = floor.store
  const origin = typeof window !== "undefined" ? window.location.origin : "https://majhevents.com"
  const free = (fam: string) => floor.units.filter((u) => u.active && u.family === fam && u.live.state === "available").length
  const total = (fam: string) => floor.units.filter((u) => u.active && u.family === fam).length
  return (
    <div className="flex h-screen flex-col bg-background text-sm">
      <div className="border-b p-3">
        <p className="font-semibold">{s.name}</p>
        <div className="mt-2 flex gap-1">
          <button onClick={() => setTab("tonight")} className={`rounded px-3 py-1 ${tab === "tonight" ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>What's on</button>
          <button onClick={() => setTab("ask")} className={`rounded px-3 py-1 ${tab === "ask" ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>Ask the Tigress</button>
        </div>
      </div>
      {tab === "tonight" ? (
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          <div className="grid grid-cols-2 gap-2">
            {total("tabletop") > 0 && <div className="rounded border p-2"><p className="text-2xl font-bold">{free("tabletop")}<span className="text-sm font-normal text-muted-foreground">/{total("tabletop")}</span></p><p className="text-xs">tables free now</p></div>}
            {total("station") > 0 && <div className="rounded border p-2"><p className="text-2xl font-bold">{free("station")}<span className="text-sm font-normal text-muted-foreground">/{total("station")}</span></p><p className="text-xs">stations free now</p></div>}
          </div>
          <a className="block rounded bg-primary px-3 py-2 text-center text-primary-foreground" href={`${origin}/stores/${s.slug}#book`} target="_blank" rel="noreferrer">Book a table or station</a>
          <p className="font-medium">Events</p>
          {events.length === 0 && <p className="text-muted-foreground">No events posted right now.</p>}
          {events.map((e) => (
            <a key={e.id} href={`${origin}/esports/tournaments/${e.slug}`} target="_blank" rel="noreferrer" className="block rounded border p-2 hover:bg-muted">
              <p className="font-medium">{e.name}</p>
              <p className="text-xs text-muted-foreground">{e.start ? inZone(e.start, s.timezone) : "Date to be announced"}{e.game ? ` · ${e.game}` : ""} · {e.players}{e.max ? `/${e.max}` : ""} players · {e.entry_fee_cents ? money(e.entry_fee_cents) : "Free"}</p>
              {e.status === "in_progress" && <p className="text-xs text-primary">Live now: see pairings and tables</p>}
            </a>
          ))}
          <a className="block text-center underline" href={`${origin}/stores/${s.slug}`} target="_blank" rel="noreferrer">The full store page, the shelf and the floor</a>
          <p className="text-center text-[10px] text-muted-foreground">Run by MAJH EVENTS</p>
        </div>
      ) : (
        <div className="min-h-0 flex-1"><GuardianDock embedded deploymentKey={widgetKey} host={host} /></div>
      )}
    </div>
  )
}
