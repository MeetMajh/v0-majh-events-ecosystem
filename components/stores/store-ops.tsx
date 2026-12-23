"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { FloorPlan } from "@/components/stores/floor-plan"
import { STATE_STYLE, inZone, money, reasonText, todayIn, zonedToIso, type Floor, type Unit } from "@/lib/stores"

/*
  Running the store day to day (migrations 196-198): the front desk (today's bookings, check-in, walk-ins, out-of-service),
  event nights (link a tournament, hold tables, the live board with table moves, exports for the official system),
  the units list (labels, seats, stations' hardware), and staff shifts. Every button calls one store_* function.
*/
type Res = { ok: boolean; reason?: string; [k: string]: unknown }
async function call(fn: string, args: Record<string, unknown>): Promise<Res> {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, reason: error.message }
  return (data as Res) ?? { ok: false }
}

// ---------------------------------------------------------------- front desk
type Booking = { id: string; resource: string; code: string; kind: string; status: string; starts: string; ends: string; party: number
  fee_cents: number; note: string | null; who: string | null; tournament: string | null; tournament_name: string | null; checked_in_at: string | null }

export function FrontDesk({ floor }: { floor: Floor }) {
  const router = useRouter()
  const tz = floor.store.timezone
  const [day, setDay] = useState(todayIn(tz))
  const [rows, setRows] = useState<Booking[]>([])
  const [note, setNote] = useState<string | null>(null)
  const [sel, setSel] = useState<Unit | null>(null)
  const [wkind, setWkind] = useState(floor.kinds.find((k) => floor.units.some((u) => u.kind === k.kind))?.kind ?? "table")
  const [wmin, setWmin] = useState(120)
  const [wwho, setWwho] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const from = zonedToIso(day, "00:00", tz)
    const to = new Date(new Date(from).getTime() + 86400000).toISOString()
    const r = await call("store_bookings_list", { p_store: floor.store.id, p_from: from, p_to: to })
    setRows((r.bookings as Booking[]) ?? [])
  }, [day, tz, floor.store.id])
  useEffect(() => { void load() }, [load])

  async function act(id: string, action: string) {
    setBusy(true)
    const r = await call("store_booking_update", { p_booking: id, p_action: action })
    setBusy(false); setNote(r.ok ? "Done." : reasonText(r.reason)); void load(); router.refresh()
  }
  async function walkIn() {
    setBusy(true); setNote(null)
    const isPerson = /@|^@?[a-z0-9_.-]+$/i.test(wwho.trim()) && !/\s/.test(wwho.trim())
    const r = await call("store_walk_in", { p_store: floor.store.id, p_kind: wkind, p_minutes: wmin, p_person: isPerson ? wwho.trim() : null, p_guest: isPerson ? null : (wwho.trim() || "Walk-in"), p_party: 2 })
    setBusy(false)
    if (!r.ok) {
      // a guest name that looked like a username: retry as a guest
      if (r.reason === "person_not_found") {
        const g = await call("store_walk_in", { p_store: floor.store.id, p_kind: wkind, p_minutes: wmin, p_person: null, p_guest: wwho.trim(), p_party: 2 })
        setNote(g.ok ? `Seated at ${g.code}.` : reasonText(g.reason))
      } else setNote(reasonText(r.reason))
    } else setNote(`Seated at ${r.code}.`)
    setWwho(""); void load(); router.refresh()
  }
  async function setStatus(u: Unit, status: string) {
    const noteText = status === "available" ? null : prompt("What's wrong? (shown on the floor)") ?? null
    const r = await call("store_resource_update", { p_resource: u.id, p_patch: { status, status_note: noteText } })
    setNote(r.ok ? `${u.code} is now ${status}.` : reasonText(r.reason)); router.refresh()
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">Seat a walk-in</CardTitle><CardDescription>Takes the first free unit of that kind and checks them in now.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-2">
          <select aria-label="Kind" className="h-9 rounded-md border bg-background px-2 text-sm" value={wkind} onChange={(e) => setWkind(e.target.value)}>
            {floor.kinds.filter((k) => floor.units.some((u) => u.kind === k.kind)).map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <select aria-label="Minutes" className="h-9 rounded-md border bg-background px-2 text-sm" value={wmin} onChange={(e) => setWmin(Number(e.target.value))}>
            {[30, 60, 90, 120, 180, 240, 360].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
          </select>
          <Input className="w-56" value={wwho} onChange={(e) => setWwho(e.target.value)} placeholder="Username, email or a name" />
          <Button disabled={busy} onClick={walkIn}>Seat them</Button>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader><CardTitle className="text-base">The floor now</CardTitle><CardDescription>Tap a unit to take it out of service or bring it back.</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            <FloorPlan floor={floor} selected={sel?.id} onSelect={setSel} compact />
            {sel && (
              <div className="flex flex-wrap items-center gap-2 rounded border p-2 text-sm">
                <b>{sel.kind_label} {sel.code}</b><Badge variant="outline" className={STATE_STYLE[sel.live.state].cls}>{STATE_STYLE[sel.live.state].label}</Badge>
                {sel.status === "available"
                  ? <Button size="sm" variant="outline" onClick={() => setStatus(sel, "maintenance")}>Out of service</Button>
                  : <Button size="sm" variant="outline" onClick={() => setStatus(sel, "available")}>Back in service</Button>}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Bookings</CardTitle>
            <Input type="date" className="h-8 w-40" value={day} onChange={(e) => setDay(e.target.value)} />
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {rows.length === 0 && <p className="text-muted-foreground">No bookings that day.</p>}
            {rows.map((b) => (
              <div key={b.id} className="rounded border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{b.code}</b>
                  <span>{inZone(b.starts, tz, { hour: "numeric", minute: "2-digit" })}–{inZone(b.ends, tz, { hour: "numeric", minute: "2-digit" })}</span>
                  <Badge variant="secondary">{b.kind.replace("_", " ")}</Badge><Badge variant="outline">{b.status.replace("_", " ")}</Badge>
                </div>
                <p className="text-muted-foreground">{b.tournament_name ?? b.who ?? "—"}{b.party > 1 ? ` · ${b.party} people` : ""}{b.fee_cents ? ` · ${money(b.fee_cents)} at the desk` : ""}{b.note ? ` · ${b.note}` : ""}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {b.status === "booked" && b.kind !== "event_hold" && b.kind !== "maintenance" && <Button size="sm" disabled={busy} onClick={() => act(b.id, "check_in")}>Check in</Button>}
                  {["booked", "checked_in"].includes(b.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(b.id, "finish")}>{b.status === "checked_in" ? "They've left" : "End now"}</Button>}
                  {b.status === "booked" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(b.id, "cancel")}>Cancel</Button>}
                  {b.status === "booked" && b.kind === "casual" && new Date(b.starts) < new Date() && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(b.id, "no_show")}>No-show</Button>}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- event nights
type Linkable = { id: string; name: string; status: string; start: string | null; store_id: string | null; official_system: string; kind: string | null }
type Board = {
  ok: boolean; staff: boolean
  tournament: { id: string; name: string; slug: string; status: string; kind: string | null; official_system: string; official_label: string; official_note: string; official_ref: string | null; official_url: string | null; players: number; checked_in: number; start: string | null; max: number | null }
  round: { id: string; number: number; status: string } | null
  matches: Array<{ id: string; table: string | null; resource: string | null; auto: boolean; table_number: number | null; status: string; is_bye: boolean; feature: boolean; p1: string | null; p2: string | null; p1_wins: number | null; p2_wins: number | null; draws: number | null; furniture: string | null }>
  holds: Array<{ id: string; code: string; starts: string; ends: string }>
  systems: Array<{ key: string; label: string; method: string; games: string | null; url: string | null; note: string }>
}

export function EventNight({ floor }: { floor: Floor }) {
  const tz = floor.store.timezone
  const [list, setList] = useState<Linkable[]>([])
  const [tid, setTid] = useState<string | null>(null)
  const [board, setBoard] = useState<Board | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sys, setSys] = useState("majh"); const [ref, setRef] = useState(""); const [kind, setKind] = useState("table")
  const [hDate, setHDate] = useState(todayIn(tz)); const [hFrom, setHFrom] = useState("18:00"); const [hHours, setHHours] = useState(5); const [hCount, setHCount] = useState("")

  const loadList = useCallback(async () => {
    const { data } = await createClient().rpc("store_linkable_tournaments", { p_store: floor.store.id })
    const l = (data as Linkable[]) ?? []
    setList(l)
    setTid((cur) => cur ?? l.find((t) => t.store_id === floor.store.id)?.id ?? null)
  }, [floor.store.id])
  const loadBoard = useCallback(async () => {
    if (!tid) { setBoard(null); return }
    const { data } = await createClient().rpc("store_event_board", { p_tournament: tid })
    const b = data as Board
    setBoard(b)
    if (b?.tournament) { setSys(b.tournament.official_system); setRef(b.tournament.official_ref ?? ""); setKind(b.tournament.kind ?? "table") }
  }, [tid])
  useEffect(() => { void loadList() }, [loadList])
  useEffect(() => { void loadBoard() }, [loadBoard])
  useEffect(() => {
    if (!tid) return
    const ch = createClient().channel(`store-board-${tid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_matches", filter: `tournament_id=eq.${tid}` }, () => void loadBoard())
      .subscribe()
    return () => { void createClient().removeChannel(ch) }
  }, [tid, loadBoard])

  const linked = list.find((t) => t.id === tid)?.store_id === floor.store.id
  async function link(on: boolean) {
    if (!tid) return
    setBusy(true)
    const r = await call("store_link_tournament", { p_tournament: tid, p_store: on ? floor.store.id : null, p_kind: kind, p_official_system: sys, p_official_ref: ref || null })
    setBusy(false); setNote(r.ok ? (on ? "Linked. New pairings get tables automatically." : "Unlinked; its tables and holds are released.") : reasonText(r.reason))
    void loadList(); void loadBoard()
  }
  async function hold() {
    if (!tid) return
    setBusy(true)
    const start = zonedToIso(hDate, hFrom, tz)
    const end = new Date(new Date(start).getTime() + hHours * 3600000).toISOString()
    const r = await call("store_hold_for_event", { p_tournament: tid, p_start: start, p_end: end, p_count: hCount ? Number(hCount) : null, p_resources: null })
    setBusy(false)
    const skipped = (r.skipped_busy as string[] | undefined) ?? []
    setNote(r.ok ? `Held ${r.held} of ${r.wanted}.${skipped.length ? ` Already booked, skipped: ${skipped.join(", ")}.` : ""}` : reasonText(r.reason))
    void loadBoard()
  }
  async function assign() {
    if (!board?.round) return
    setBusy(true)
    const r = await call("store_assign_round", { p_round: board.round.id })
    setBusy(false); setNote(r.ok ? `Assigned ${r.assigned}.${Number(r.no_free_unit) ? ` ${r.no_free_unit} still need a table: free one up or add tables.` : ""}` : reasonText(r.reason))
    void loadBoard()
  }
  async function move(matchId: string, resource: string) {
    setBusy(true)
    const r = await call("store_match_table_set", { p_match: matchId, p_resource: resource })
    setBusy(false); setNote(r.ok ? `Moved to ${r.code}; both players were told.` : reasonText(r.reason)); void loadBoard()
  }
  const units = floor.units.filter((u) => u.kind === (board?.tournament.kind ?? kind) && u.active && u.status === "available")

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">Tonight's event</CardTitle>
          <CardDescription>Link a tournament you run to this store. When it pairs a round, every match gets the next free table (event holds first) and players see their table and seat.</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {list.length === 0 ? (
            <p className="text-muted-foreground">No tournaments you organise are open. <Link href="/dashboard/tournaments/new" className="underline">Create one</Link>, then link it here.</p>
          ) : (
            <>
              <select aria-label="Tournament" className="h-9 w-full rounded-md border bg-background px-2" value={tid ?? ""} onChange={(e) => setTid(e.target.value || null)}>
                <option value="">Pick a tournament…</option>
                {list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.start ? ` · ${inZone(t.start, tz, { month: "short", day: "numeric" })}` : ""}{t.store_id === floor.store.id ? " (linked)" : ""}</option>)}
              </select>
              {tid && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="text-xs">Plays on
                    <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={kind} onChange={(e) => setKind(e.target.value)}>
                      {floor.kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}s</option>)}
                    </select></label>
                  <label className="text-xs">Official reporting
                    <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={sys} onChange={(e) => setSys(e.target.value)}>
                      {(board?.systems ?? [{ key: "majh", label: "MAJH (unsanctioned)" } as Board["systems"][number]]).map((s) => <option key={s.key} value={s.key}>{s.label}{s.games ? ` · ${s.games}` : ""}</option>)}
                    </select></label>
                  <label className="text-xs">Official event ID (optional)<Input className="mt-1" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. EventLink event number" /></label>
                </div>
              )}
              {tid && <div className="flex gap-2">
                <Button disabled={busy} onClick={() => link(true)}>{linked ? "Save" : "Link to this store"}</Button>
                {linked && <Button variant="outline" disabled={busy} onClick={() => link(false)}>Unlink</Button>}
              </div>}
              {board?.tournament && <p className="text-xs text-muted-foreground">{board.systems.find((s) => s.key === sys)?.note}</p>}
            </>
          )}
        </CardContent>
      </Card>

      {linked && board?.tournament && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Hold tables for the event</CardTitle>
              <CardDescription>{board.tournament.players} registered · {board.tournament.checked_in} checked in. Held tables can't be booked by customers and are used first.</CardDescription></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex flex-wrap items-end gap-2">
                <Input type="date" className="w-40" value={hDate} onChange={(e) => setHDate(e.target.value)} />
                <Input type="time" className="w-28" value={hFrom} onChange={(e) => setHFrom(e.target.value)} />
                <select aria-label="Hours" className="h-9 rounded-md border bg-background px-2" value={hHours} onChange={(e) => setHHours(Number(e.target.value))}>
                  {[2, 3, 4, 5, 6, 8, 10, 12].map((h) => <option key={h} value={h}>{h} hours</option>)}
                </select>
                <Input className="w-36" value={hCount} onChange={(e) => setHCount(e.target.value.replace(/\D/g, ""))} placeholder={`How many (auto: players ÷ 2)`} />
                <Button disabled={busy} onClick={hold}>Hold</Button>
              </div>
              {board.holds.length > 0 && <p>Held: {board.holds.map((h) => h.code).join(", ")} · {inZone(board.holds[0].starts, tz)} to {inZone(board.holds[0].ends, tz, { hour: "numeric", minute: "2-digit" })}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div><CardTitle className="text-base">{board.round ? `Round ${board.round.number} (${board.round.status})` : "No rounds yet"}</CardTitle>
                <CardDescription>Pair rounds from the tournament controller; tables appear here as soon as pairings exist.</CardDescription></div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline"><Link href={`/dashboard/tournaments/${board.tournament.id}`}>Tournament controller</Link></Button>
                <Button asChild size="sm" variant="outline"><Link href={`/stores/${floor.store.slug}/board/${board.tournament.id}`} target="_blank">Pairings screen</Link></Button>
                {board.round && board.matches.some((m) => !m.is_bye && !m.table && !["confirmed", "completed"].includes(m.status)) && <Button size="sm" disabled={busy} onClick={assign}>Give tables to the rest</Button>}
              </div>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {board.matches.length === 0 && <p className="text-muted-foreground">No pairings yet.</p>}
              {board.matches.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
                  <span className="w-14 font-mono font-semibold">{m.is_bye ? "BYE" : m.table ?? "—"}</span>
                  <span className="flex-1">{m.p1 ?? "?"} <span className="text-muted-foreground">(seat 1)</span>{m.is_bye ? "" : <> vs {m.p2 ?? "?"} <span className="text-muted-foreground">(seat 2)</span></>}</span>
                  {m.furniture && <span className="text-xs text-muted-foreground">{m.furniture}</span>}
                  <Badge variant="outline">{m.status}{m.status === "confirmed" ? ` ${m.p1_wins ?? 0}-${m.p2_wins ?? 0}${m.draws ? `-${m.draws}` : ""}` : ""}</Badge>
                  {!m.is_bye && !["confirmed", "completed"].includes(m.status) && (
                    <select aria-label="Move to" className="h-8 rounded-md border bg-background px-1 text-xs" value="" disabled={busy}
                      onChange={(e) => e.target.value && move(m.id, e.target.value)}>
                      <option value="">{m.table ? "Move to…" : "Give table…"}</option>
                      {units.filter((u) => u.id !== m.resource && u.live.state !== "occupied").map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Report to the official system</CardTitle>
              <CardDescription>{board.tournament.official_note}</CardDescription></CardHeader>
            <CardContent className="flex flex-wrap gap-2 text-sm">
              {[["eventlink", "EventLink reconciliation (CSV)"], ["melee", "Melee.gg results (CSV)"], ["startgg", "start.gg sets (CSV)"], ["toornament", "Toornament matches (CSV)"], ["standings", "Standings (CSV)"], ["json", "Everything (JSON)"]].map(([f, l]) => (
                <Button key={f} asChild size="sm" variant={f === board.tournament.official_system ? "default" : "outline"}>
                  <a href={`/api/stores/export/${board.tournament.id}?format=${f}`} download>{l}</a>
                </Button>
              ))}
              {board.tournament.official_url && <Button asChild size="sm" variant="ghost"><a href={board.tournament.official_url} target="_blank" rel="noreferrer">Open {board.tournament.official_label}</a></Button>}
              <p className="w-full text-xs text-muted-foreground">These files hold player names: organisers only. A MAJH result is not a sanctioned result until the official system records it.</p>
            </CardContent>
          </Card>
        </>
      )}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- units
export function UnitsEditor({ floor }: { floor: Floor }) {
  const router = useRouter()
  const [note, setNote] = useState<string | null>(null)
  const [addKind, setAddKind] = useState("table"); const [addN, setAddN] = useState(1)
  const [open, setOpen] = useState<string | null>(null)
  async function add() {
    const r = await call("store_resource_add", { p_store: floor.store.id, p_kind: addKind, p_count: addN, p_room: null, p_furniture: null })
    setNote(r.ok ? `Added ${addN}. Place them on the floor plan.` : reasonText(r.reason)); router.refresh()
  }
  async function patch(u: Unit, p: Record<string, unknown>) {
    const r = await call("store_resource_update", { p_resource: u.id, p_patch: p })
    setNote(r.ok ? `${u.code} saved.` : reasonText(r.reason)); router.refresh()
  }
  const groups = floor.kinds.map((k) => ({ k, units: floor.units.filter((u) => u.kind === k.kind) })).filter((g) => g.units.length)
  return (
    <div className="space-y-4">
      <Card><CardContent className="flex flex-wrap items-end gap-2 p-4 text-sm">
        <span>Add</span>
        <Input type="number" min={1} max={64} className="w-20" value={addN} onChange={(e) => setAddN(Math.max(1, Math.min(64, Number(e.target.value) || 1)))} />
        <select aria-label="Kind" className="h-9 rounded-md border bg-background px-2" value={addKind} onChange={(e) => setAddKind(e.target.value)}>
          {floor.kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}{k.prefix || k.numbering === "letter" ? ` (${k.numbering === "letter" ? "A, B, C…" : `${k.prefix}01, ${k.prefix}02…`})` : ""}</option>)}
        </select>
        <Button onClick={add}>Add</Button>
        <span className="text-xs text-muted-foreground">Numbering continues from the last one. Thirty-two tables and sixteen stations are only the starting set.</span>
      </CardContent></Card>
      {groups.map(({ k, units }) => (
        <Card key={k.kind}>
          <CardHeader><CardTitle className="text-base">{k.label}s ({units.filter((u) => u.active).length} in use)</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {units.map((u) => (
              <div key={u.id} className="rounded border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="w-12 font-mono">{u.code}</b>
                  <span className="flex-1 text-muted-foreground">{u.label ?? ""}{u.furniture ? ` · on ${floor.furniture.find((f) => f.id === u.furniture)?.label}` : ""} · {u.seats} seats{u.is_feature ? " · feature" : ""}{!u.bookable ? " · not bookable" : ""}{u.hourly_cents ? ` · ${money(u.hourly_cents)}/h` : ""}</span>
                  <Badge variant="outline" className={STATE_STYLE[u.live.state].cls}>{u.active ? STATE_STYLE[u.live.state].label : "Removed"}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === u.id ? null : u.id)}>{open === u.id ? "Close" : "Edit"}</Button>
                </div>
                {open === u.id && <UnitForm unit={u} floor={floor} onSave={(p) => patch(u, p)} />}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

function UnitForm({ unit, floor, onSave }: { unit: Unit; floor: Floor; onSave: (p: Record<string, unknown>) => void }) {
  const c = unit.config as Record<string, unknown>
  const [f, setF] = useState({
    label: unit.label ?? "", code: unit.code, seats: unit.seats, is_feature: unit.is_feature, bookable: unit.bookable, accessible: unit.accessible,
    hourly: unit.hourly_cents ? (unit.hourly_cents / 100).toFixed(2) : "", furniture: unit.furniture ?? "", active: unit.active,
    hardware: String(c.hardware ?? ""), model: String(c.model ?? ""), display: String(c.display ?? ""), controllers: String(c.controllers ?? ""),
    games: Array.isArray(c.games) ? (c.games as string[]).join(", ") : "", peripherals: Array.isArray(c.peripherals) ? (c.peripherals as string[]).join(", ") : "",
  })
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const station = unit.family === "station"
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-3">
      <label className="text-xs">Label<Input className="mt-1" value={f.label} onChange={(e) => set("label", e.target.value)} placeholder="e.g. Window table" /></label>
      <label className="text-xs">Code<Input className="mt-1" value={f.code} onChange={(e) => set("code", e.target.value)} maxLength={8} /></label>
      <label className="text-xs">Seats<Input type="number" min={1} max={64} className="mt-1" value={f.seats} onChange={(e) => set("seats", Number(e.target.value) || 1)} /></label>
      <label className="text-xs">Hourly fee ($, blank = free)<Input className="mt-1" value={f.hourly} onChange={(e) => set("hourly", e.target.value.replace(/[^\d.]/g, ""))} /></label>
      {unit.family === "tabletop" && (
        <label className="text-xs">On furniture
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.furniture} onChange={(e) => set("furniture", e.target.value)}>
            <option value="">(free-standing)</option>
            {floor.furniture.filter((x) => floor.furniture_kinds.find((k) => k.kind === x.kind)?.unit_kind).map((x) => <option key={x.id} value={x.id}>{x.label} · {x.kind_label}</option>)}
          </select></label>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.is_feature} onChange={(e) => set("is_feature", e.target.checked)} /> Feature table</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.bookable} onChange={(e) => set("bookable", e.target.checked)} /> Bookable online</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.accessible} onChange={(e) => set("accessible", e.target.checked)} /> Accessible</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> In use</label>
      </div>
      {station && (<>
        <label className="text-xs">Hardware
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.hardware} onChange={(e) => set("hardware", e.target.value)}>
            {["console", "pc", "arcade", "vr", "handheld", "other"].map((h) => <option key={h} value={h}>{h}</option>)}
          </select></label>
        <label className="text-xs">Model<Input className="mt-1" value={f.model} onChange={(e) => set("model", e.target.value)} placeholder="e.g. PlayStation 5" /></label>
        <label className="text-xs">Display<Input className="mt-1" value={f.display} onChange={(e) => set("display", e.target.value)} placeholder="e.g. 27in 144Hz" /></label>
        <label className="text-xs">Controllers<Input type="number" min={0} className="mt-1" value={f.controllers} onChange={(e) => set("controllers", e.target.value)} /></label>
        <label className="text-xs sm:col-span-2">Games (comma separated)<Input className="mt-1" value={f.games} onChange={(e) => set("games", e.target.value)} /></label>
        <label className="text-xs sm:col-span-3">Peripherals (comma separated)<Input className="mt-1" value={f.peripherals} onChange={(e) => set("peripherals", e.target.value)} placeholder="Fight sticks, headsets…" /></label>
      </>)}
      <div className="sm:col-span-3">
        <Button size="sm" onClick={() => {
          const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean)
          const p: Record<string, unknown> = {
            label: f.label, code: f.code, seats: f.seats, is_feature: f.is_feature, bookable: f.bookable, accessible: f.accessible, active: f.active,
            hourly_cents: f.hourly ? Math.round(Number(f.hourly) * 100) : 0,
          }
          if (unit.family === "tabletop") p.furniture_id = f.furniture || null
          if (station) p.config = { hardware: f.hardware, model: f.model, display: f.display, controllers: Number(f.controllers) || 0, games: list(f.games), peripherals: list(f.peripherals), players: f.seats }
          onSave(p)
        }}>Save {unit.code}</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- shifts
type Shift = { id: string; user: string; who: string; role: string; area: string | null; starts: string; ends: string; status: string; note: string | null; clock_in_at: string | null; clock_out_at: string | null; tournament: string | null; tournament_name: string | null }
type Team = { user: string; who: string; username: string | null; role: string; role_label: string }
type ShiftData = { ok: boolean; manager: boolean; shifts: Shift[]; team: Team[]; roles: Array<{ role: string; label: string; can_manage: boolean }> }

export function Shifts({ floor }: { floor: Floor }) {
  const tz = floor.store.timezone
  const [week, setWeek] = useState(todayIn(tz))
  const [d, setD] = useState<ShiftData | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [events, setEvents] = useState<Linkable[]>([])
  const [s, setS] = useState({ person: "", role: "staff", date: todayIn(tz), from: "17:00", to: "23:00", area: "", tournament: "" })
  const [m, setM] = useState({ person: "", role: "staff" })
  const load = useCallback(async () => {
    const from = zonedToIso(week, "00:00", tz)
    const to = new Date(new Date(from).getTime() + 7 * 86400000).toISOString()
    const r = await call("store_shifts_list", { p_store: floor.store.id, p_from: from, p_to: to })
    setD(r as unknown as ShiftData)
    const { data } = await createClient().rpc("store_linkable_tournaments", { p_store: floor.store.id })
    setEvents(((data as Linkable[]) ?? []).filter((t) => t.store_id === floor.store.id))
  }, [week, tz, floor.store.id])
  useEffect(() => { void load() }, [load])

  async function addShift() {
    const start = zonedToIso(s.date, s.from, tz)
    let end = zonedToIso(s.date, s.to, tz)
    if (new Date(end) <= new Date(start)) end = new Date(new Date(end).getTime() + 86400000).toISOString()
    const r = await call("store_shift_set", { p_store: floor.store.id, p_shift: null, p_person: s.person.trim(), p_role: s.role, p_start: start, p_end: end, p_area: s.area || null, p_tournament: s.tournament || null, p_note: null })
    setNote(r.ok ? "Shift added; they've been notified." : reasonText(r.reason)); void load()
  }
  async function act(id: string, action: string) {
    const r = await call("store_shift_update", { p_shift: id, p_action: action })
    setNote(r.ok ? "Done." : reasonText(r.reason)); void load()
  }
  async function team(person: string, role: string | null) {
    const r = await call("store_staff_set", { p_store: floor.store.id, p_person: person, p_role: role })
    setNote(r.ok ? (role ? "Added to the team." : "Removed from the team.") : reasonText(r.reason)); setM({ person: "", role: "staff" }); void load()
  }
  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!d.ok) return <p className="text-sm">{reasonText(d as unknown as string)}</p>
  const days = Array.from({ length: 7 }, (_, i) => new Date(new Date(zonedToIso(week, "12:00", tz)).getTime() + i * 86400000))
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Rota</CardTitle>
          <label className="text-xs">Week from <Input type="date" className="inline-block h-8 w-40" value={week} onChange={(e) => setWeek(e.target.value)} /></label>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm md:grid-cols-7">
          {days.map((day) => {
            const key = inZone(day.toISOString(), tz, { year: "numeric", month: "2-digit", day: "2-digit" })
            const todays = d.shifts.filter((x) => inZone(x.starts, tz, { year: "numeric", month: "2-digit", day: "2-digit" }) === key)
            return (
              <div key={key} className="rounded border p-2">
                <p className="text-xs font-semibold">{inZone(day.toISOString(), tz, { weekday: "short", month: "short", day: "numeric" })}</p>
                {todays.length === 0 && <p className="text-xs text-muted-foreground">—</p>}
                {todays.map((x) => (
                  <div key={x.id} className="mt-1 rounded bg-muted p-1 text-xs">
                    <p className="font-medium">{x.who}</p>
                    <p>{inZone(x.starts, tz, { hour: "numeric", minute: "2-digit" })}–{inZone(x.ends, tz, { hour: "numeric", minute: "2-digit" })} · {x.role}{x.area ? ` · ${x.area}` : ""}</p>
                    {x.tournament_name && <p className="text-muted-foreground">{x.tournament_name}</p>}
                    <p className="text-muted-foreground">{x.status.replace("_", " ")}{x.clock_in_at ? ` ${inZone(x.clock_in_at, tz, { hour: "numeric", minute: "2-digit" })}` : ""}{x.clock_out_at ? `–${inZone(x.clock_out_at, tz, { hour: "numeric", minute: "2-digit" })}` : ""}</p>
                    {d.manager && ["scheduled", "accepted", "declined"].includes(x.status) && <button className="text-destructive underline" onClick={() => act(x.id, "cancel")}>Cancel</button>}
                    {d.manager && ["scheduled", "accepted"].includes(x.status) && <button className="ml-2 underline" onClick={() => act(x.id, "clock_in")}>Clock in</button>}
                    {d.manager && x.status === "clocked_in" && <button className="underline" onClick={() => act(x.id, "clock_out")}>Clock out</button>}
                  </div>
                ))}
              </div>
            )
          })}
        </CardContent>
      </Card>
      {d.manager && (
        <Card>
          <CardHeader><CardTitle className="text-base">Add a shift</CardTitle><CardDescription>One person can't have two shifts at once; they accept or decline it under My store visits.</CardDescription></CardHeader>
          <CardContent className="grid gap-2 text-sm sm:grid-cols-4">
            <select aria-label="Person" className="h-9 rounded-md border bg-background px-2" value={s.person} onChange={(e) => setS({ ...s, person: e.target.value })}>
              <option value="">Who?</option>
              {d.team.map((t) => <option key={t.user} value={t.user}>{t.who} ({t.role_label})</option>)}
            </select>
            <select aria-label="Role" className="h-9 rounded-md border bg-background px-2" value={s.role} onChange={(e) => setS({ ...s, role: e.target.value })}>
              {d.roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
            </select>
            <Input type="date" value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} />
            <div className="flex gap-1"><Input type="time" value={s.from} onChange={(e) => setS({ ...s, from: e.target.value })} /><Input type="time" value={s.to} onChange={(e) => setS({ ...s, to: e.target.value })} /></div>
            <Input value={s.area} onChange={(e) => setS({ ...s, area: e.target.value })} placeholder="Area: front desk, floor, judge station…" />
            <select aria-label="Event" className="h-9 rounded-md border bg-background px-2" value={s.tournament} onChange={(e) => setS({ ...s, tournament: e.target.value })}>
              <option value="">Not for an event</option>
              {events.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <Button disabled={!s.person} onClick={addShift}>Add shift</Button>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-base">Team</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {d.team.map((t) => (
            <div key={t.user} className="flex items-center gap-2">
              <span className="flex-1">{t.who}{t.username ? ` (@${t.username})` : ""}</span><Badge variant="secondary">{t.role_label}</Badge>
              {d.manager && <button className="text-xs text-destructive underline" onClick={() => { if (confirm(`Remove ${t.who} from the team?`)) void team(t.user, null) }}>Remove</button>}
            </div>
          ))}
          {d.manager && (
            <div className="flex flex-wrap gap-2 pt-2">
              <Input className="w-56" value={m.person} onChange={(e) => setM({ ...m, person: e.target.value })} placeholder="Username or email" />
              <select aria-label="Role" className="h-9 rounded-md border bg-background px-2" value={m.role} onChange={(e) => setM({ ...m, role: e.target.value })}>
                {d.roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
              </select>
              <Button disabled={!m.person.trim()} onClick={() => team(m.person.trim(), m.role)}>Add to team</Button>
            </div>
          )}
        </CardContent>
      </Card>
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}
