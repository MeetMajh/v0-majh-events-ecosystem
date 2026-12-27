"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { inZone, money, reasonText } from "@/lib/stores"

/*
  A person's life in game stores (my_store_life, migration 197): tonight's table and seat, bookings, pickup holds,
  and (for store teams) shifts to accept, decline and clock in/out. Every button is one store_* function.
*/
export type Life = {
  seats: Array<{ match: string; tournament: string; tournament_id: string; store: string; slug: string; round: number | null; table: string; kind_label: string; seat: number; opponent: string | null; room: string | null; furniture: string | null }>
  bookings: Array<{ id: string; store: string; slug: string; code: string; kind_label: string; starts: string; ends: string; status: string; fee_cents: number; timezone: string }>
  shifts: Array<{ id: string; store: string; store_id: string; role: string; area: string | null; starts: string; ends: string; status: string; timezone: string; tournament: string | null }>
  holds: Array<{ id: string; store: string; slug: string; product: string; qty: number; price_cents: number; status: string; expires_at: string }>
  stores: Array<{ id: string; name: string; slug: string; role: string }>
}

export type MyOrder = { id: string; number: string; status: string; method: string; total_cents: number; tax_cents: number; store: string; slug: string
  created_at: string; paid_at: string | null; expires_at: string | null; items: Array<{ name: string; qty: number }> }

export function MyStoreLife({ life, orders = [], paid }: { life: Life; orders?: MyOrder[]; paid?: string }) {
  const router = useRouter()
  const [note, setNote] = useState<string | null>(null)
  async function call(fn: string, args: Record<string, unknown>, ok: string) {
    const { data, error } = await createClient().rpc(fn, args)
    const d = data as { ok: boolean; reason?: string } | null
    setNote(error ? error.message : d?.ok ? ok : reasonText(d?.reason)); router.refresh()
  }
  const now = Date.now()
  return (
    <div className="space-y-4">
      {life.seats.length > 0 && (
        <Card className="border-primary">
          <CardHeader><CardTitle className="text-base">Your table now</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {life.seats.map((s) => (
              <div key={s.match} className="rounded-lg bg-primary/10 p-4">
                <p className="text-3xl font-bold">{s.kind_label} {s.table} · Seat {s.seat}</p>
                <p className="text-sm">{s.tournament}{s.round ? `, round ${s.round}` : ""} at {s.store}{s.furniture ? ` · on ${s.furniture}` : ""}{s.room ? ` · ${s.room}` : ""}</p>
                <p className="text-sm">Opponent: <b>{s.opponent ?? "to be confirmed"}</b> (seat {s.seat === 1 ? 2 : 1})</p>
                <Button asChild size="sm" variant="outline" className="mt-2"><Link href="/dashboard/player-controller">Report the result</Link></Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {paid && <p className="rounded border border-emerald-500 bg-emerald-500/10 p-3 text-sm">Thanks! Order {paid} is paid (it shows as paid once the card payment is confirmed, usually within a minute). Downloads are below; anything else is picked up at the counter.</p>}
      {orders.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Online orders</CardTitle><CardDescription>Show the order number at the counter to pick up.</CardDescription></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {orders.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
                <span className="flex-1"><b className="font-mono">{o.number}</b> at <Link className="underline" href={`/stores/${o.slug}`}>{o.store}</Link> · {o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} · {money(o.total_cents)} ({o.method})</span>
                <Badge variant={o.status === "paid" ? "default" : "outline"}>{o.status === "paid" ? "ready to pick up" : o.status === "pending" ? "waiting for payment" : o.status === "collected" ? "complete" : o.status}</Badge>
                {o.status === "pending" && <Button size="sm" variant="ghost" onClick={async () => {
                  const r = await fetch(`/api/stores/orders/${o.id}/cancel`, { method: "POST" }); const j = await r.json().catch(() => ({}))
                  setNote(j.ok ? `${o.number} cancelled; nothing was charged.` : reasonText(j.reason)); router.refresh()
                }}>Cancel</Button>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-base">Bookings</CardTitle><CardDescription>Check in at the front desk when you arrive.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {life.bookings.length === 0 && <p className="text-muted-foreground">No bookings. <Link href="/stores" className="underline">Find a store</Link> to book a table or station.</p>}
          {life.bookings.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
              <span className="flex-1"><b>{b.kind_label} {b.code}</b> at <Link className="underline" href={`/stores/${b.slug}`}>{b.store}</Link> · {inZone(b.starts, b.timezone)}–{inZone(b.ends, b.timezone, { hour: "numeric", minute: "2-digit" })}{b.fee_cents ? ` · ${money(b.fee_cents)} at the desk` : ""}</span>
              <Badge variant="outline">{b.status.replace("_", " ")}</Badge>
              {b.status === "booked" && <Button size="sm" variant="ghost" onClick={() => call("store_booking_update", { p_booking: b.id, p_action: "cancel" }, "Booking cancelled.")}>Cancel</Button>}
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Held for pickup</CardTitle><CardDescription>Pay at the counter when you collect.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {life.holds.length === 0 && <p className="text-muted-foreground">Nothing held. Store pages list what's on the shelf.</p>}
          {life.holds.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
              <span className="flex-1">{h.qty} × {h.product} at <Link className="underline" href={`/stores/${h.slug}`}>{h.store}</Link> · {money(h.price_cents * h.qty)}{h.status === "held" ? ` · until ${new Date(h.expires_at).toLocaleDateString()}` : ""}</span>
              <Badge variant="outline">{h.status}</Badge>
              {h.status === "held" && <Button size="sm" variant="ghost" onClick={() => call("store_hold_update", { p_hold: h.id, p_action: "cancel" }, "Hold cancelled.")}>Cancel</Button>}
            </div>
          ))}
        </CardContent>
      </Card>
      {(life.shifts.length > 0 || life.stores.length > 0) && (
        <Card>
          <CardHeader><CardTitle className="text-base">My shifts</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {life.shifts.length === 0 && <p className="text-muted-foreground">No upcoming shifts.</p>}
            {life.shifts.map((s) => {
              const start = new Date(s.starts).getTime(); const end = new Date(s.ends).getTime()
              const canClock = now >= start - 30 * 60000 && now <= end
              return (
                <div key={s.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
                  <span className="flex-1"><b>{s.store}</b> · {inZone(s.starts, s.timezone)}–{inZone(s.ends, s.timezone, { hour: "numeric", minute: "2-digit" })} · {s.role}{s.area ? ` · ${s.area}` : ""}{s.tournament ? ` · ${s.tournament}` : ""}</span>
                  <Badge variant="outline">{s.status.replace("_", " ")}</Badge>
                  {["scheduled", "declined"].includes(s.status) && <Button size="sm" onClick={() => call("store_shift_update", { p_shift: s.id, p_action: "accept" }, "Accepted.")}>Accept</Button>}
                  {["scheduled", "accepted"].includes(s.status) && <Button size="sm" variant="ghost" onClick={() => call("store_shift_update", { p_shift: s.id, p_action: "decline" }, "Declined; the managers were told.")}>Decline</Button>}
                  {["scheduled", "accepted"].includes(s.status) && canClock && <Button size="sm" variant="outline" onClick={() => call("store_shift_update", { p_shift: s.id, p_action: "clock_in" }, "Clocked in.")}>Clock in</Button>}
                  {s.status === "clocked_in" && <Button size="sm" variant="outline" onClick={() => call("store_shift_update", { p_shift: s.id, p_action: "clock_out" }, "Clocked out.")}>Clock out</Button>}
                </div>
              )
            })}
            {life.stores.length > 0 && <p className="pt-1">Your stores: {life.stores.map((s, i) => <span key={s.id}>{i ? ", " : ""}<Link className="underline" href={`/dashboard/store/${s.id}`}>{s.name}</Link> ({s.role})</span>)}</p>}
          </CardContent>
        </Card>
      )}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}
