"use client"

import { useCallback, useEffect, useState, useTransition } from "react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"

type Line = { id: string; name: string; quantity: number; status: string; station: string | null; notes: string | null; fired_at: string | null; ready_at: string | null }
type Ticket = { id: string; order_number: string; status: string; type: string; source: string; notes: string | null; created_at: string; items: Line[] | null }

const NEXT: Record<string, string> = { queued: "preparing", preparing: "ready", ready: "served" }
const LABEL: Record<string, string> = { queued: "Start", preparing: "Ready", ready: "Served" }

function minutesSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
}

export function KdsBoard({ tenantId, businessName, station, initial }: { tenantId: string; businessName: string; station: string | null; initial: Ticket[] }) {
  const [tickets, setTickets] = useState<Ticket[]>(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [, tick] = useState(0)

  const refresh = useCallback(async () => {
    const supabase = createClient()
    const { data, error } = await supabase.rpc("kds_board", { p_tenant: tenantId, p_station: station })
    if (error) setError(error.message)
    else { setError(null); setTickets((data as Ticket[]) ?? []) }
  }, [tenantId, station])

  // Live: any change to this business's orders or lines refreshes the board.
  useEffect(() => {
    const supabase = createClient()
    const channel = supabase
      .channel(`kds-${tenantId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `tenant_id=eq.${tenantId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_items", filter: `tenant_id=eq.${tenantId}` }, refresh)
      .subscribe()
    const clock = setInterval(() => tick((n) => n + 1), 30000)
    const poll = setInterval(refresh, 60000) // a safety net if the live connection drops
    return () => { supabase.removeChannel(channel); clearInterval(clock); clearInterval(poll) }
  }, [tenantId, refresh])

  const advance = (line: Line) => {
    const next = NEXT[line.status]
    if (!next) return
    startTransition(async () => {
      const supabase = createClient()
      const { error } = await supabase.rpc("kds_set_item_status", { p_item: line.id, p_status: next })
      if (error) setError(error.message)
      await refresh()
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold text-foreground">Kitchen · {businessName}{station ? ` · ${station}` : ""}</h1>
        <p className="text-sm text-muted-foreground">{tickets.length} open</p>
      </div>
      {error && <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {tickets.length === 0 && <p className="py-16 text-center text-muted-foreground">No open orders.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {tickets.map((t) => {
          const age = minutesSince(t.created_at)
          return (
            <div key={t.id} className={`rounded-xl border p-3 ${age >= 15 ? "border-destructive" : age >= 8 ? "border-yellow-500" : "border-border"} bg-card`}>
              <div className="mb-2 flex items-baseline justify-between">
                <span className="font-mono text-lg font-bold">{t.order_number}</span>
                <span className="text-xs text-muted-foreground">{age} min · {t.source} · {t.status}</span>
              </div>
              {t.notes && <p className="mb-2 text-xs italic text-muted-foreground">{t.notes}</p>}
              <div className="space-y-2">
                {(t.items ?? []).map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg bg-background p-2">
                    <div className="min-w-0">
                      <p className={`truncate text-sm font-medium ${l.status === "ready" ? "text-green-500" : "text-foreground"}`}>{l.quantity} × {l.name}</p>
                      <p className="text-xs text-muted-foreground">{l.station ?? "Counter"}{l.notes ? ` · ${l.notes}` : ""}</p>
                    </div>
                    {NEXT[l.status] && (
                      <Button size="sm" variant={l.status === "preparing" ? "default" : "outline"} disabled={pending} onClick={() => advance(l)}>
                        {LABEL[l.status]}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
