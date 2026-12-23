"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { FloorPlan } from "@/components/stores/floor-plan"
import { money, reasonText, todayIn, zonedToIso, inZone, type Floor, type Unit } from "@/lib/stores"

/*
  The customer side of a store (migrations 196-198): the live floor, booking a table or station (store_availability ->
  store_book; the database refuses overlaps), and the shelf (store_catalog -> store_hold_place: held for pickup, paid at
  the counter). Guests see everything; booking and holds ask them to sign in.
*/
type Avail = { id: string; code: string; label: string | null; seats: number; hourly_cents: number; config: Record<string, unknown>; is_feature: boolean; accessible: boolean }

export function LiveFloor({ floor, signedIn }: { floor: Floor; signedIn: boolean }) {
  const [sel, setSel] = useState<Unit | null>(null)
  return (
    <div className="space-y-3">
      <FloorPlan floor={floor} selected={sel?.id} onSelect={setSel} />
      {sel && (
        <Card>
          <CardContent className="space-y-1 p-4 text-sm">
            <p className="font-semibold">{sel.kind_label} {sel.code}{sel.label ? ` · ${sel.label}` : ""}</p>
            <p className="text-muted-foreground">{sel.seats} seat{sel.seats > 1 ? "s" : ""}{sel.family === "tabletop" && sel.seats === 2 ? " (Player 1 and Player 2)" : ""}{sel.accessible ? " · accessible" : ""}{sel.is_feature ? " · feature table" : ""}</p>
            {sel.family === "station" && (
              <p className="text-muted-foreground">{[sel.config?.hardware, sel.config?.model, sel.config?.display, sel.config?.controllers ? `${sel.config.controllers} controllers` : null].filter(Boolean).join(" · ")}
                {Array.isArray(sel.config?.games) && (sel.config.games as string[]).length > 0 ? ` · Games: ${(sel.config.games as string[]).join(", ")}` : ""}</p>
            )}
            <p>{({ available: "Free now.", reserved: `Booked from ${inZone(sel.live.from, floor.store.timezone, { hour: "numeric", minute: "2-digit" })}.`, pending: "Booked now; waiting for the guest to check in.", occupied: sel.live.why === "match" ? "A tournament match is on it." : "In use.", held: "Held for tonight's event.", unavailable: `Out of service${sel.live.note ? ` (${sel.live.note})` : ""}.` } as Record<string, string>)[sel.live.state]}</p>
            {sel.bookable && sel.active && sel.status === "available" && (
              signedIn ? <a href="#book" className="text-primary underline">Book {sel.code}</a> : <Link href={`/auth/login?next=/stores/${floor.store.slug}%23book`} className="text-primary underline">Sign in to book</Link>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export function BookingForm({ floor, signedIn }: { floor: Floor; signedIn: boolean }) {
  const router = useRouter()
  const tz = floor.store.timezone
  const slot = Number(floor.store.settings.booking_slot_minutes ?? 30)
  const maxMin = Number(floor.store.settings.booking_max_minutes ?? 240)
  const kinds = floor.kinds.filter((k) => floor.units.some((u) => u.kind === k.kind && u.bookable && u.active))
  const [kind, setKind] = useState(kinds[0]?.kind ?? "table")
  const [date, setDate] = useState(todayIn(tz))
  const [time, setTime] = useState("18:00")
  const [minutes, setMinutes] = useState(Math.min(120, maxMin))
  const [party, setParty] = useState(2)
  const [list, setList] = useState<Avail[] | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // start times inside that day's opening hours (all day if the store hasn't set hours for it)
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay()
  const hrs = floor.store.hours.find((h) => h.day === dow)
  const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m }
  const openM = hrs ? toMin(hrs.open) : 0
  const closeM = hrs ? Math.max(toMin(hrs.close), openM + slot) : 24 * 60
  const times: string[] = []
  for (let m = Math.ceil(openM / slot) * slot; m + slot <= closeM + 1 && m < 24 * 60; m += slot) times.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`)
  const closedThatDay = floor.store.hours.length > 0 && !hrs
  const durations: number[] = []
  for (let m = slot; m <= maxMin; m += slot) durations.push(m)

  async function find() {
    setBusy(true); setNote(null)
    const start = zonedToIso(date, time, tz)
    const end = new Date(new Date(start).getTime() + minutes * 60000).toISOString()
    const { data, error } = await createClient().rpc("store_availability", { p_store: floor.store.id, p_kind: kind, p_start: start, p_end: end })
    setBusy(false)
    if (error) { setNote(error.message); return }
    setList(((data as Avail[]) ?? []).filter((a) => a.seats >= party))
  }
  async function book(a: Avail) {
    setBusy(true); setNote(null)
    const start = zonedToIso(date, time, tz)
    const end = new Date(new Date(start).getTime() + minutes * 60000).toISOString()
    const { data, error } = await createClient().rpc("store_book", { p_resource: a.id, p_start: start, p_end: end, p_party: party, p_note: null })
    setBusy(false)
    const d = data as { ok: boolean; reason?: string; code?: string; fee_cents?: number } | null
    if (error || !d?.ok) { setNote(error?.message ?? reasonText(d?.reason)); if (d?.reason === "taken") void find(); return }
    setNote(`Booked ${d.code} for ${inZone(start, tz)}.${d.fee_cents ? ` Pay ${money(d.fee_cents)} at the front desk.` : ""} It's in My store visits; check in at the front desk when you arrive.`)
    setList(null); router.refresh()
  }

  if (kinds.length === 0) return <p className="text-sm text-muted-foreground">This store doesn't take online bookings yet. Ask at the front desk.</p>
  return (
    <div id="book" className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-5">
        <label className="text-xs">What
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={kind} onChange={(e) => { setKind(e.target.value); setList(null) }}>
            {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select></label>
        <label className="text-xs">Date<Input type="date" className="mt-1" value={date} min={todayIn(tz)} onChange={(e) => { setDate(e.target.value); setList(null) }} /></label>
        <label className="text-xs">Start
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={times.includes(time) ? time : ""} onChange={(e) => { setTime(e.target.value); setList(null) }}>
            <option value="" disabled>{closedThatDay ? "Closed that day" : "Pick a time"}</option>
            {!closedThatDay && times.map((t) => <option key={t} value={t}>{t}</option>)}
          </select></label>
        <label className="text-xs">How long
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={minutes} onChange={(e) => { setMinutes(Number(e.target.value)); setList(null) }}>
            {durations.map((m) => <option key={m} value={m}>{m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`}</option>)}
          </select></label>
        <label className="text-xs">Players<Input type="number" min={1} max={16} className="mt-1" value={party} onChange={(e) => { setParty(Math.max(1, Number(e.target.value) || 1)); setList(null) }} /></label>
      </div>
      <p className="text-xs text-muted-foreground">Times are the store's local time ({tz}).</p>
      <Button onClick={find} disabled={busy || closedThatDay || !times.includes(time)}>Show what's free</Button>
      {list && list.length === 0 && <p className="text-sm">Nothing free for that time. Try another time or length.</p>}
      {list && list.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-3">
          {list.map((a) => (
            <Card key={a.id}><CardContent className="space-y-1 p-3 text-sm">
              <p className="font-semibold">{a.code}{a.label ? ` · ${a.label}` : ""} {a.is_feature && <Badge variant="secondary">Feature</Badge>}</p>
              <p className="text-muted-foreground">{a.seats} seats{a.hourly_cents ? ` · ${money(a.hourly_cents)}/hour, paid at the desk` : " · free"}</p>
              {a.config?.model ? <p className="text-xs text-muted-foreground">{String(a.config.model)}</p> : null}
              {signedIn ? <Button size="sm" disabled={busy} onClick={() => book(a)}>Book {a.code}</Button>
                : <Button asChild size="sm" variant="outline"><Link href={`/auth/login?next=/stores/${floor.store.slug}%23book`}>Sign in to book</Link></Button>}
            </CardContent></Card>
          ))}
        </div>
      )}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

type Product = { id: string; name: string; category: string; subcategory: string | null; brand: string | null; variant: string | null; condition: string | null
  price_cents: number; image_url: string | null; description: string | null; preorder: boolean; release_date: string | null; available: number }
type Catalog = { ok: boolean; categories: Array<{ key: string; label: string; count: number }>; products: Product[]; hold_days: number }

export function Shelf({ slug, signedIn }: { slug: string; signedIn: boolean }) {
  const [cat, setCat] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [data, setData] = useState<Catalog | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function load(c = cat, query = q) {
    const { data: d } = await createClient().rpc("store_catalog", { p_store: slug, p_category: c, p_q: query || null })
    setData(d as Catalog)
  }
  useEffect(() => { void load(null, "") }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function hold(p: Product) {
    setBusy(true); setNote(null)
    const { data: d, error } = await createClient().rpc("store_hold_place", { p_product: p.id, p_qty: 1 })
    setBusy(false)
    const r = d as { ok: boolean; reason?: string; max?: number } | null
    if (error || !r?.ok) { setNote(error?.message ?? reasonText(r?.reason)); return }
    setNote(`Held: ${p.name}. Pick it up and pay at the counter within ${data?.hold_days ?? 3} days. It's in My store visits.`)
    void load()
  }
  if (!data) return <p className="text-sm text-muted-foreground">Loading the shelf…</p>
  if (data.products.length === 0 && !cat && !q) return <p className="text-sm text-muted-foreground">This store hasn't listed products online yet.</p>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={cat === null ? "default" : "outline"} onClick={() => { setCat(null); void load(null) }}>All</Button>
        {data.categories.map((c) => <Button key={c.key} size="sm" variant={cat === c.key ? "default" : "outline"} onClick={() => { setCat(c.key); void load(c.key) }}>{c.label} ({c.count})</Button>)}
        <form className="ml-auto flex gap-2" onSubmit={(e) => { e.preventDefault(); void load() }}>
          <Input className="h-8 w-44" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the shelf" />
          <Button size="sm" type="submit" variant="outline">Search</Button>
        </form>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.products.map((p) => (
          <Card key={p.id}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{p.name}</CardTitle>
              <CardDescription>{[p.brand, p.variant, p.condition?.replace(/_/g, " ")].filter(Boolean).join(" · ")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {p.image_url && /^https:\/\//.test(p.image_url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image_url} alt="" className="h-32 w-full rounded object-contain" />
              )}
              <p className="text-lg font-semibold">{money(p.price_cents)}</p>
              <p className={p.available > 0 ? "text-emerald-600" : "text-muted-foreground"}>
                {p.preorder ? `Pre-order${p.release_date ? ` · out ${p.release_date}` : ""}` : p.available > 0 ? `${p.available} in stock` : "Out of stock"}
              </p>
              {(p.available > 0 || p.preorder) && (signedIn
                ? <Button size="sm" disabled={busy} onClick={() => hold(p)}>{p.preorder ? "Pre-order for pickup" : "Hold for pickup"}</Button>
                : <Button asChild size="sm" variant="outline"><Link href={`/auth/login?next=/stores/${slug}`}>Sign in to hold one</Link></Button>)}
            </CardContent>
          </Card>
        ))}
      </div>
      {data.products.length === 0 && <p className="text-sm">Nothing matches.</p>}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}
