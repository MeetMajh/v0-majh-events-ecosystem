"use client"

import { InteractiveControls, type LivePlacement } from "@/components/overlay/interactive"
import { useEffect, useState } from "react"
import { TipAlertsCard } from "@/components/overlay/tip-alerts"
import Link from "next/link"
import { Copy, ExternalLink, Minus, Plus, RotateCcw, SkipForward } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { BoardPreview } from "@/components/overlay/board-preview"
import { callRpc, pct, seatColor, shortLink, useBoardState, type BoardSeat, type BoardState } from "@/lib/overlay-boards"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

type FormatRow = { key: string; label: string; value_label: string; starting_value: number; seats_default: number; seats_max: number }

function useFlash() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t) }, [msg])
  return { msg, ok: (text: string) => setMsg({ ok: true, text }), err: (text: string) => setMsg({ ok: false, text }) }
}

function Flash({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null
  return <p className={cn("rounded-md px-3 py-2 text-sm", msg.ok ? "bg-green-500/10 text-green-600" : "bg-destructive/10 text-destructive")}>{msg.text}</p>
}

function SeatCard({ board, seat, onError }: { board: BoardState; seat: BoardSeat; onError: (t: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState("")
  const [form, setForm] = useState({ name: seat.name, commander_name: seat.commander_name ?? "", deck_name: seat.deck_name ?? "", accent_color: seat.accent_color ?? "", value: String(seat.value) })
  useEffect(() => {
    if (!editing) setForm({ name: seat.name, commander_name: seat.commander_name ?? "", deck_name: seat.deck_name ?? "", accent_color: seat.accent_color ?? "", value: String(seat.value) })
  }, [seat, editing])
  const color = seatColor(seat)
  const others = board.seats.filter((s) => s.seat !== seat.seat)
  const disabled = busy || !board.can_write || board.status !== "active"

  const adjust = async (delta: number, field = "value", from?: number) => {
    if (!delta) return
    setBusy(true)
    const r = await callRpc("overlay_board_adjust", { p_board: board.id, p_seat: seat.seat, p_delta: delta, p_field: field, p_from_seat: from ?? null })
    setBusy(false)
    if (!r.ok) onError(r.error!)
  }
  const save = async () => {
    const value = Number(form.value)
    if (!Number.isInteger(value)) { onError("Life must be a whole number."); return }
    setBusy(true)
    const r = await callRpc("overlay_board_set_seat", { p_board: board.id, p_seat: seat.seat, p_patch: {
      name: form.name, commander_name: form.commander_name, deck_name: form.deck_name, accent_color: form.accent_color, value } })
    setBusy(false)
    if (!r.ok) onError(r.error!); else setEditing(false)
  }
  const toggleOut = async () => {
    setBusy(true)
    const r = await callRpc("overlay_board_set_seat", { p_board: board.id, p_seat: seat.seat, p_patch: { eliminated: !seat.eliminated } })
    setBusy(false)
    if (!r.ok) onError(r.error!)
  }

  return (
    <div className={cn("rounded-lg border p-3", seat.eliminated && "opacity-70")} style={{ borderLeft: `6px solid ${color}` }}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{seat.name} {seat.is_me && <Badge variant="secondary" className="ml-1">You</Badge>}</p>
          {(seat.commander_name || seat.deck_name) && <p className="truncate text-xs text-muted-foreground">{seat.commander_name || seat.deck_name}</p>}
        </div>
        <div className="text-right">
          <p className="text-4xl font-black tabular-nums leading-none">{seat.value}</p>
          <p className="text-[11px] text-muted-foreground">{board.format.value_label}{seat.eliminated ? " · out" : ""}</p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2">
        {[-5, -1, 1, 5].map((d) => (
          <Button key={d} type="button" variant={d < 0 ? "outline" : "secondary"} className="h-12 text-lg font-bold" disabled={disabled} onClick={() => adjust(d)}>
            {d > 0 ? `+${d}` : d}
          </Button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <Input inputMode="numeric" placeholder="Amount, e.g. -7" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9-]/g, ""))} className="h-9" disabled={disabled} />
        <Button type="button" variant="outline" className="h-9" disabled={disabled || !/^-?\d+$/.test(amount) || Number(amount) === 0}
                onClick={async () => { await adjust(Number(amount)); setAmount("") }}>Apply</Button>
      </div>

      {board.format.poison_out !== null && (
        <div className="mt-2 flex items-center justify-between text-sm">
          <span>Poison <b>{seat.poison}</b> / {board.format.poison_out}</span>
          <span className="flex gap-1">
            <Button type="button" size="icon" variant="outline" className="h-8 w-8" disabled={disabled || seat.poison === 0} onClick={() => adjust(-1, "poison")} aria-label="Remove poison"><Minus className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="outline" className="h-8 w-8" disabled={disabled} onClick={() => adjust(1, "poison")} aria-label="Add poison"><Plus className="h-4 w-4" /></Button>
          </span>
        </div>
      )}

      {board.format.commander_damage_out !== null && others.length > 0 && (
        <div className="mt-2 space-y-1 rounded-md bg-muted/40 p-2">
          <p className="text-xs font-medium text-muted-foreground">Commander damage taken (also lowers life; out at {board.format.commander_damage_out})</p>
          {others.map((o) => {
            const dmg = Number(seat.commander_damage?.[String(o.seat)] ?? 0)
            return (
              <div key={o.seat} className="flex items-center justify-between text-sm">
                <span className="truncate">from {o.name}: <b>{dmg}</b></span>
                <span className="flex gap-1">
                  <Button type="button" size="icon" variant="outline" className="h-7 w-7" disabled={disabled || dmg === 0} onClick={() => adjust(-1, "commander_damage", o.seat)} aria-label={`Less damage from ${o.name}`}><Minus className="h-3 w-3" /></Button>
                  <Button type="button" size="icon" variant="outline" className="h-7 w-7" disabled={disabled} onClick={() => adjust(1, "commander_damage", o.seat)} aria-label={`More damage from ${o.name}`}><Plus className="h-3 w-3" /></Button>
                </span>
              </div>
            )
          })}
        </div>
      )}

      {board.can_write && board.status === "active" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing((v) => !v)}>{editing ? "Close" : "Edit seat"}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={toggleOut}>{seat.eliminated ? "Back in the game" : "Mark out"}</Button>
        </div>
      )}
      {editing && (
        <div className="mt-2 grid gap-2">
          <div><Label className="text-xs">Name on screen</Label><Input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          {board.format.shows_commander
            ? <div><Label className="text-xs">Commander</Label><Input value={form.commander_name} maxLength={80} placeholder="e.g. Gray Merchant of Asphodel" onChange={(e) => setForm({ ...form, commander_name: e.target.value })} /></div>
            : <div><Label className="text-xs">Deck</Label><Input value={form.deck_name} maxLength={80} placeholder="e.g. Mono-red aggro" onChange={(e) => setForm({ ...form, deck_name: e.target.value })} /></div>}
          <div className="grid grid-cols-2 gap-2">
            <div><Label className="text-xs">{board.format.value_label} now</Label><Input inputMode="numeric" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value.replace(/[^0-9-]/g, "") })} /></div>
            <div><Label className="text-xs">Colour</Label>
              <div className="flex gap-2"><input type="color" aria-label="Seat colour" className="h-9 w-10 rounded border bg-transparent" value={form.accent_color || color} onChange={(e) => setForm({ ...form, accent_color: e.target.value })} />
                <Button type="button" size="sm" variant="ghost" onClick={() => setForm({ ...form, accent_color: "" })}>Default</Button></div></div>
          </div>
          <Button type="button" disabled={busy} onClick={save}>Save seat</Button>
        </div>
      )}
    </div>
  )
}

function SettingsCard({ board, formats, flash }: { board: BoardState; formats: FormatRow[]; flash: ReturnType<typeof useFlash> }) {
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState(board.title ?? "")
  useEffect(() => setTitle(board.title ?? ""), [board.title])
  const configure = async (patch: Record<string, unknown>, done?: string) => {
    setBusy(true)
    const r = await callRpc("overlay_board_configure", { p_board: board.id, p_patch: patch })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else if (done) flash.ok(done)
  }
  const fmt = formats.find((f) => f.key === board.format.key)
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Board settings</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex gap-2">
          <Input value={title} maxLength={120} placeholder="Title (shown when 'Show title' is on)" onChange={(e) => setTitle(e.target.value)} />
          <Button type="button" variant="outline" disabled={busy || title === (board.title ?? "")} onClick={() => configure({ title }, "Title saved.")}>Save</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label className="text-xs">Game format</Label>
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={board.format.key} disabled={busy}
                    onChange={(e) => { if (confirm("Changing the format resets every seat to its starting value. Continue?")) configure({ format_key: e.target.value }, "Format changed and seats reset.") }}>
              {formats.map((f) => <option key={f.key} value={f.key}>{f.label} ({f.value_label} {f.starting_value})</option>)}
            </select>
          </div>
          <div>
            <Label className="text-xs">Seats</Label>
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={board.seats.length} disabled={busy}
                    onChange={(e) => configure({ seats: Number(e.target.value) }, "Seats changed.")}>
              {Array.from({ length: fmt?.seats_max ?? board.format.seats_max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <Label className="text-xs">Layout</Label>
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={board.layout} disabled={busy}
                    onChange={(e) => configure({ layout: e.target.value })}>
              <option value="corners">Corners</option><option value="bottom">Along the bottom</option><option value="top">Along the top</option>
            </select>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {([["show_avatars", "Show pictures"], ["show_commander", board.format.shows_commander ? "Show commanders" : "Show decks"], ["show_title", "Show title"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <span>{label}</span>
              <Switch checked={!!board[k]} disabled={busy} onCheckedChange={(v) => configure({ [k]: v })} />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Label className="text-xs">Accent colour</Label>
          <input type="color" aria-label="Accent colour" className="h-8 w-10 rounded border bg-transparent" value={board.accent_color || "#7c3aed"}
                 onChange={(e) => configure({ accent_color: e.target.value })} />
          <span className="flex-1" />
          {board.status === "active"
            ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { if (confirm("Archive this board? The overlay stops showing it.")) configure({ status: "archived" }, "Board archived.") }}>Archive board</Button>
            : <Button type="button" size="sm" disabled={busy} onClick={() => configure({ status: "active" }, "Board restored.")}>Restore board</Button>}
        </div>
      </CardContent>
    </Card>
  )
}

function HelpersCard({ board, flash }: { board: BoardState; flash: ReturnType<typeof useFlash> }) {
  const [list, setList] = useState<{ user_id: string; name: string }[]>([])
  const [q, setQ] = useState("")
  const [busy, setBusy] = useState(false)
  const load = async () => {
    const { data } = await createClient().rpc("overlay_board_helpers_list", { p_board: board.id })
    setList((data as { user_id: string; name: string }[]) ?? [])
  }
  useEffect(() => { load() }, [board.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    setBusy(true)
    const { data } = await createClient().rpc("overlay_find_person", { p_query: q })
    const f = (data ?? {}) as { found?: boolean; user_id?: string; name?: string; reason?: string }
    if (!f.found || !f.user_id) { setBusy(false); flash.err(f.reason === "too_short" ? "Type a full username or e-mail address." : "No MAJH account has that exact username or e-mail."); return }
    const r = await callRpc("overlay_board_helper_set", { p_board: board.id, p_user: f.user_id, p_enabled: true })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${f.name} can now run this board.`); setQ(""); load() }
  }
  const remove = async (id: string) => {
    const r = await callRpc("overlay_board_helper_set", { p_board: board.id, p_user: id, p_enabled: false })
    if (!r.ok) flash.err(r.error!); else load()
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Who else can run it</CardTitle>
        <CardDescription>A judge or a friend at the table can update life from their own phone. They can't add sponsors.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex gap-2">
          <Input value={q} placeholder="Exact username or e-mail" onChange={(e) => setQ(e.target.value)} />
          <Button type="button" variant="outline" disabled={busy || q.trim().length < 3} onClick={add}>Add</Button>
        </div>
        {list.length === 0 ? <p className="text-muted-foreground">Nobody yet.</p> : list.map((h) => (
          <div key={h.user_id} className="flex items-center justify-between rounded-md border px-3 py-1.5">
            <span>{h.name}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => remove(h.user_id)}>Remove</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

type Placeable = { id: string; sponsor: string; kind: string; name: string; image_url: string | null; headline: string | null; slots: { key: string; label: string; per_seat: boolean }[] }
type PlacementRow = { id: string; slot: string; seat: number | null; short_code: string; status: string; live: boolean; sponsor: string;
  asset: { name: string; kind: string; image_url: string | null; headline: string | null; review_status: string } }

export function SponsorsCard({ kind, refId, seats, flash }: { kind: "overlay_board" | "tournament"; refId: string; seats?: BoardSeat[]; flash: ReturnType<typeof useFlash> }) {
  const [assets, setAssets] = useState<Placeable[]>([])
  const [rows, setRows] = useState<PlacementRow[]>([])
  const [pick, setPick] = useState({ asset: "", slot: "", seat: "" })
  const [busy, setBusy] = useState(false)
  const load = async () => {
    const supabase = createClient()
    const [{ data: a }, { data: p }] = await Promise.all([supabase.rpc("placeable_assets"), supabase.rpc("placements_for", { p_kind: kind, p_ref: refId })])
    setAssets((a as Placeable[]) ?? [])
    setRows((p as PlacementRow[]) ?? [])
  }
  useEffect(() => { load() }, [kind, refId]) // eslint-disable-line react-hooks/exhaustive-deps
  const asset = assets.find((a) => a.id === pick.asset)
  const slot = asset?.slots.find((s) => s.key === pick.slot)
  const place = async () => {
    setBusy(true)
    const r = await callRpc("placement_create", { p_asset: pick.asset, p_kind: kind, p_ref: refId, p_slot: pick.slot, p_seat: slot?.per_seat && pick.seat ? Number(pick.seat) : null })
    setBusy(false)
    if (!r.ok) { flash.err(r.error!); return }
    const share = r.data?.share as { status?: string; bps?: number } | undefined
    const shareText = share?.status === "house_sponsor" ? "MAJH's own promotion, so no revenue share applies."
      : share?.status === "locked" ? `Your share of this sponsor's money is locked at ${pct(share.bps)}.` : "Revenue sharing is switched off for now."
    flash.ok(`On air. Short link: ${shortLink(String(r.data?.short_code))}. ${shareText}`)
    setPick({ asset: "", slot: "", seat: "" }); load()
  }
  const update = async (id: string, status: string) => {
    if (status === "ended" && !confirm("End this placement? It comes off the overlay and its short link stops sending people to the sponsor.")) return
    const r = await callRpc("placement_update", { p_placement: id, p_patch: { status } })
    if (!r.ok) flash.err(r.error!); else load()
  }
  const slotLabel = (k: string) => ({ seat_badge: "Seat bar logo", title_sponsor: "Presented by", corner_bug: "Corner logo", lower_third_banner: "Bottom banner" } as Record<string, string>)[k] ?? k
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Sponsors on this overlay</CardTitle>
        <CardDescription>
          Put an approved sponsor asset on the overlay. Air time and clicks are counted for the sponsor's report.
          Run your own sponsor account on <Link href="/dashboard/sponsors" className="underline">Sponsors</Link>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {rows.length === 0 ? <p className="text-muted-foreground">No sponsors on this overlay.</p> : rows.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
            {p.asset.image_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.asset.image_url} alt="" className="h-7 max-w-[70px] object-contain" />}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{p.sponsor} · {p.asset.name}</p>
              <p className="text-xs text-muted-foreground">{slotLabel(p.slot)}{p.seat ? ` · seat ${p.seat}` : ""} · {shortLink(p.short_code)}</p>
            </div>
            <Badge variant={p.live ? "default" : "secondary"}>{p.live ? "Live" : p.status === "paused" ? "Paused" : p.asset.review_status !== "approved" ? "Back in review" : "Not live"}</Badge>
            {p.status === "active" && <Button type="button" size="sm" variant="ghost" onClick={() => update(p.id, "paused")}>Pause</Button>}
            {p.status === "paused" && <Button type="button" size="sm" variant="ghost" onClick={() => update(p.id, "active")}>Resume</Button>}
            <Button type="button" size="sm" variant="ghost" onClick={() => update(p.id, "ended")}>End</Button>
          </div>
        ))}
        {assets.length === 0 ? (
          <p className="text-muted-foreground">No sponsor assets are available to you yet. A sponsor makes an asset open to everyone or invites you, and MAJH approves it.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-4">
            <select className="h-9 rounded-md border bg-background px-2 sm:col-span-2" value={pick.asset} onChange={(e) => setPick({ asset: e.target.value, slot: "", seat: "" })}>
              <option value="">Pick a sponsor asset…</option>
              {assets.map((a) => <option key={a.id} value={a.id}>{a.sponsor} · {a.name} ({a.kind})</option>)}
            </select>
            <select className="h-9 rounded-md border bg-background px-2" value={pick.slot} disabled={!asset} onChange={(e) => setPick({ ...pick, slot: e.target.value, seat: "" })}>
              <option value="">Where…</option>
              {asset?.slots.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            {slot?.per_seat && kind === "overlay_board" ? (
              <select className="h-9 rounded-md border bg-background px-2" value={pick.seat} onChange={(e) => setPick({ ...pick, seat: e.target.value })}>
                <option value="">Every seat</option>
                {(seats ?? []).map((s) => <option key={s.seat} value={s.seat}>Seat {s.seat}: {s.name}</option>)}
              </select>
            ) : <span />}
            <Button type="button" className="sm:col-span-4" disabled={busy || !pick.asset || !pick.slot} onClick={place}>Put on the overlay</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function DemoNotice({ board, isAdmin, flash }: { board: BoardState; isAdmin: boolean; flash: ReturnType<typeof useFlash> }) {
  const [busy, setBusy] = useState(false)
  const demo = board.environment === "demo"
  if (!demo && !isAdmin) return null
  const flip = async () => {
    const reason = prompt(demo
      ? "Why is this board now real? Its future activity will count in sponsor reports. (At least 5 characters)"
      : "Why is this a demo board? Its activity, past and future, will be left out of sponsor reports. (At least 5 characters)")
    if (!reason) return
    setBusy(true)
    const r = await callRpc("overlay_board_set_environment", { p_board: board.id, p_environment: demo ? "production" : "demo", p_reason: reason })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else flash.ok(demo ? "Board marked real." : `Board marked demo. ${r.data?.events_relabelled ?? 0} earlier events relabelled as demo.`)
  }
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm", demo && "border-amber-500/50 bg-amber-500/10")}>
      <span>{demo
        ? "Demo board. Everything works as normal, but its air time and clicks are kept apart from sponsor reports, and it never creates money records."
        : "Real board: sponsor activity here counts in reports."}</span>
      {isAdmin && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={flip}>{demo ? "Mark real" : "Mark as demo"}</Button>}
    </div>
  )
}

export function BoardController({ initial, formats, origin, isAdmin = false }: { initial: BoardState; formats: FormatRow[]; origin: string; isAdmin?: boolean }) {
  const { state } = useBoardState(initial.id, initial)
  const flash = useFlash()
  const [busy, setBusy] = useState(false)
  const board = state ?? initial
  const overlayUrl = `${origin}/overlay/board/${board.id}`

  const reset = async (next: boolean) => {
    if (!next && !confirm("Reset every seat to its starting value?")) return
    setBusy(true)
    const r = await callRpc("overlay_board_reset", { p_board: board.id, p_next_game: next })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else flash.ok(next ? "Next game: everyone is back to the start." : "Board reset.")
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(overlayUrl); flash.ok("Overlay link copied. Add it in OBS as a Browser source, 1920 × 1080.") }
    catch { flash.err("Couldn't copy. Select the link and copy it by hand.") }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{board.title || "Lower-third board"}</h1>
          <p className="text-sm text-muted-foreground">{board.format.label} · Game {board.game_number}{board.status === "archived" ? " · archived" : ""}</p>
        </div>
        {board.can_write && board.status === "active" && (
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => reset(false)}><RotateCcw className="mr-1 h-4 w-4" />Reset</Button>
            <Button type="button" disabled={busy} onClick={() => reset(true)}><SkipForward className="mr-1 h-4 w-4" />Next game</Button>
          </div>
        )}
      </div>
      <Flash msg={flash.msg} />
      <DemoNotice board={board} isAdmin={isAdmin} flash={flash} />

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {board.seats.map((s) => <SeatCard key={s.seat} board={board} seat={s} onError={flash.err} />)}
          </div>
        </div>
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">On the stream</CardTitle>
              <CardDescription>Add this link to OBS as a Browser source, 1920 × 1080. It updates the moment anyone changes a number.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <BoardPreview board={board} />
              <div className="flex gap-2">
                <Input readOnly value={overlayUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                <Button type="button" variant="outline" size="icon" onClick={copy} aria-label="Copy overlay link"><Copy className="h-4 w-4" /></Button>
                <Button asChild variant="outline" size="icon"><a href={overlayUrl} target="_blank" rel="noopener noreferrer" aria-label="Open overlay"><ExternalLink className="h-4 w-4" /></a></Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {board.can_write && <SettingsCard board={board} formats={formats} flash={flash} />}
      {board.can_sponsor && <SponsorsCard kind="overlay_board" refId={board.id} seats={board.seats} flash={flash} />}
      {board.can_write && board.status === "active" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Polls, predictions and sponsor drops</CardTitle>
            <CardDescription>Free for viewers: they vote on your MAJH watch page and the results show on this overlay. A drop spotlights one of your sponsors for a few minutes.</CardDescription>
          </CardHeader>
          <CardContent><InteractiveControls boardId={board.id} placements={(board.placements ?? []) as LivePlacement[]} /></CardContent>
        </Card>
      )}
      {board.can_write && <TipAlertsCard boardId={board.id} />}
      {board.is_owner && <HelpersCard board={board} flash={flash} />}
    </div>
  )
}

export { useFlash, Flash }
