"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { pct } from "@/lib/overlay-boards"
import { createClient } from "@/lib/supabase/client"

/*
  Paid sponsor placements and streamer payouts (migration 245).
  Sponsor: pick what to buy, see the minimum and the suggested price, order, pay by card (Square) or bank transfer.
  Streamer (or the event's organiser): place a paid order's logo/banner, watch it settle, see earnings reach the wallet.
  Platform admins: record bank payments, settle, refund.
*/

export const money = (c: number | null | undefined) => (c === null || c === undefined ? "-" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

const SCOPE: Record<string, { label: string; help: string }> = {
  streamer_month: { label: "One streamer, 30 days", help: "Your logo or banner on one streamer's overlay for 30 days." },
  event_night: { label: "One event night", help: "Your logo on a tournament's broadcast overlay for the event." },
  network_package: { label: "Network package, 30 days", help: "Several streamers for 30 days, paid out by each stream's share of verified views." },
}
const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  awaiting_payment: { label: "Awaiting payment", variant: "secondary" }, paid: { label: "Paid, starts soon", variant: "default" },
  delivering: { label: "Running", variant: "default" }, needs_review: { label: "Being reviewed", variant: "secondary" },
  settled: { label: "Settled", variant: "outline" }, refunding: { label: "Refunding", variant: "secondary" },
  refunded: { label: "Refunded", variant: "outline" }, cancelled: { label: "Cancelled", variant: "outline" }, expired: { label: "Expired unpaid", variant: "outline" },
}
const REASON: Record<string, string> = {
  sign_in: "Sign in first.", switched_off: "Paid placements are switched off right now.", not_found: "That isn't available.",
  not_allowed: "Only this sponsor's owners and managers can order.", sponsor_suspended: "This sponsor account is suspended.",
  house_sponsor_is_free: "A house sponsor is MAJH promoting itself: it places for free and buys nothing.",
  pilot_sponsorship_off: "The pilot sponsorship is switched off in the switchboard. It can order once MAJH turns it on.",
  bad_scope: "Pick what to buy.", below_minimum: "That's below the minimum price for this kind of placement.",
  one_streamer: "Pick exactly one streamer.", two_or_more_streamers: "A network package needs two or more streamers.",
  tournament_required: "Pick the tournament.", tournament_over: "That tournament has already finished.",
  no_such_streamer: "No MAJH account matches that streamer.", streamer_not_qualified: "That streamer hasn't met the monthly threshold for MAJH-sold sponsors yet.",
  already_paid: "That order is already paid.", admin_only: "Only platform admins can do that.", bad_method: "Pick bank transfer, check or cash.",
  reference_required: "Enter the payment reference.", amount_must_equal_price: "The amount must equal the order's price.",
  not_awaiting_payment: "That order isn't waiting for payment.", not_yours: "That isn't one of your sponsorships.",
  not_paid: "That order hasn't been paid.", already_placed: "It's already on your overlay.", not_this_sponsors_asset: "Pick one of this sponsor's assets.",
  pick_your_board: "Pick one of your own boards.", reason_required: "Say why (a few words).", not_settleable: "That order can't be settled now.",
  not_refundable: "That order can't be refunded now.", shares_already_paid: "Streamers' shares have already reached their wallets, so it can't be refunded here. Finance has to handle it.",
  asset_not_approved: "That asset hasn't been approved yet.", slot_taken: "Something is already running there. End it first.",
  asset_does_not_fit_slot: "That asset doesn't fit there. Logos go in the corner or the title; banners go along the bottom.",
}
const say = (r: unknown, fallback = "That didn't work. Try again.") => (typeof r === "string" && REASON[r]) || fallback

async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false as const, error: "The server didn't accept that. Refresh and try again." }
  const d = (data ?? {}) as { ok?: boolean; reason?: string; [k: string]: unknown }
  if (d.ok === false) return { ok: false as const, error: say(d.reason), data: d }
  return { ok: true as const, data: d }
}

type Line = { id: string; streamer: string; name: string | null; deal_source: string; share_bps: number; placed: boolean; impressions: number | null; earning_cents: number | null; earning_status: string | null }
type Order = {
  id: string; number: string; scope: string; status: string; price_cents: number; min_price_cents: number; suggested_price_cents: number | null; paid_cents: number
  related_party: boolean; starts_at: string; ends_at: string; makegood_count: number; expires_at: string | null; method: string | null; payment_ref: string | null
  checkout_url: string | null; processor_fee_cents: number | null; review_note: string | null; refund_reason: string | null; note: string | null; created_at: string
  sponsor: { id: string; name: string; class: string }; tournament: { id: string; name: string; slug: string } | null; lines: Line[]; bank_instructions: string | null
}

function Msg({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null
  return <p className={`text-sm ${m.ok ? "text-green-600" : "text-destructive"}`}>{m.text}</p>
}
const day = (s: string) => new Date(s).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })

function OrderCard({ o, children }: { o: Order; children?: React.ReactNode }) {
  const st = STATUS[o.status] ?? { label: o.status, variant: "outline" as const }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm">{o.number}</span>
        <Badge variant={st.variant}>{st.label}</Badge>
        <span className="text-sm">{SCOPE[o.scope]?.label ?? o.scope}{o.tournament ? `: ${o.tournament.name}` : ""}</span>
        {o.related_party && <Badge variant="outline">Related party</Badge>}
        <span className="ml-auto font-semibold">{money(o.price_cents)}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {day(o.starts_at)} to {day(o.ends_at)}{o.makegood_count > 0 ? " · extended free because it drew no verified views" : ""}
        {o.method ? ` · paid by ${o.method.replace("_", " ")}` : ""}{o.status === "awaiting_payment" && o.expires_at ? ` · pay by ${day(o.expires_at)}` : ""}
      </p>
      {o.lines.length > 0 && (
        <ul className="space-y-1 text-sm">
          {o.lines.map((l) => (
            <li key={l.id} className="flex flex-wrap gap-x-3">
              <span>{l.name ?? "Streamer"}</span>
              <span className="text-muted-foreground">{l.placed ? "on air" : "not placed yet"}</span>
              {l.impressions !== null && <span className="text-muted-foreground">{l.impressions} verified views</span>}
              <span className="text-muted-foreground">{pct(l.share_bps)} to the streamer{l.deal_source === "self_sourced" ? " (they brought you)" : ""}</span>
              {l.earning_cents !== null && <span className="text-muted-foreground">earned {money(l.earning_cents)}{l.earning_status ? ` (${l.earning_status})` : ""}</span>}
            </li>
          ))}
        </ul>
      )}
      {o.lines.length === 0 && o.scope === "event_night" && <p className="text-xs text-muted-foreground">A MAJH Events tournament: MAJH places it and no share is owed.</p>}
      {o.review_note && <p className="text-xs text-muted-foreground">Note: {o.review_note}</p>}
      {o.refund_reason && <p className="text-xs text-muted-foreground">Refund: {o.refund_reason}</p>}
      {children}
    </div>
  )
}

/* ------------------------------------------------------------------ the sponsor's side */
export function SponsorOrders({ sponsorId, sponsorClass }: { sponsorId: string; sponsorClass?: string }) {
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [scope, setScope] = useState("streamer_month")
  const [who, setWho] = useState("")
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([])
  const [slug, setSlug] = useState("")
  const [tournament, setTournament] = useState<{ id: string; name: string } | null>(null)
  const [quote, setQuote] = useState<{ min_cents: number; suggested_cents: number; viewer_hours_30d: number; streamers: Array<{ name: string; qualified: boolean; viewer_hours_30d: number }> } | null>(null)
  const [price, setPrice] = useState("")
  const [note, setNote] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("sponsor_placement_orders", { p_sponsor: sponsorId })
    setOrders((data as Order[] | null) ?? [])
  }, [sponsorId])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    if (p.get("paid")) setMsg({ ok: true, text: `Thanks: sponsorship ${p.get("paid")} is paid. We've told the streamers to put it up.` })
    else if (p.get("pending")) setMsg({ ok: true, text: `Square hasn't confirmed ${p.get("pending")} yet. It updates here within a few minutes.` })
  }, [])

  useEffect(() => {
    if (scope === "event_night") { setQuote(null); return }
    if (people.length === 0) { setQuote(null); return }
    createClient().rpc("placement_order_quote", { p_scope: scope, p_streamers: people.map((p) => p.id), p_tournament: null })
      .then(({ data }) => { const q = data as typeof quote & { ok: boolean }; setQuote(q?.ok ? q : null); if (q?.ok) setPrice(((q.suggested_cents) / 100).toFixed(2)) })
  }, [scope, people])

  useEffect(() => {
    if (scope !== "event_night") return
    createClient().rpc("placement_order_quote", { p_scope: "event_night", p_streamers: [], p_tournament: null })
      .then(({ data }) => { const q = data as typeof quote & { ok: boolean }; setQuote(q?.ok ? q : null); if (q?.ok) setPrice((q.min_cents / 100).toFixed(2)) })
  }, [scope])

  if (sponsorClass === "house") return null

  const addPerson = async () => {
    const q = who.trim(); if (!q) return
    const { data } = await createClient().rpc("overlay_find_person", { p_query: q })
    const p = data as { ok?: boolean; user_id?: string; id?: string; name?: string; display_name?: string; username?: string } | null
    const id = p?.user_id ?? p?.id
    if (!id) { setMsg({ ok: false, text: "No MAJH account matches that exact username or e-mail." }); return }
    if (people.some((x) => x.id === id)) return
    setPeople((cur) => (scope === "streamer_month" ? [{ id, name: p?.name ?? p?.display_name ?? p?.username ?? q }] : [...cur, { id, name: p?.name ?? p?.display_name ?? p?.username ?? q }]))
    setWho(""); setMsg(null)
  }
  const findTournament = async () => {
    const s = slug.trim().replace(/^.*\/tournaments\//, "").replace(/[/?#].*$/, "")
    if (!s) return
    const { data } = await createClient().from("tournaments").select("id, name, title, slug").eq("slug", s).maybeSingle()
    if (!data) { setTournament(null); setMsg({ ok: false, text: "No tournament has that link." }); return }
    setTournament({ id: data.id, name: (data as { title?: string | null }).title ?? data.name }); setMsg(null)
  }
  const create = async () => {
    const cents = Math.round(Number(price) * 100)
    if (!Number.isFinite(cents) || cents <= 0) { setMsg({ ok: false, text: "Enter a price." }); return }
    setBusy(true)
    const r = await rpc("placement_order_create", {
      p_sponsor: sponsorId, p_scope: scope, p_price_cents: cents, p_streamers: scope === "event_night" ? [] : people.map((p) => p.id),
      p_tournament: scope === "event_night" ? tournament?.id ?? null : null, p_starts_at: null, p_note: note || null,
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "That didn't work." }); return }
    setMsg({ ok: true, text: `Order ${String(r.data?.number)} is ready to pay.` }); setPeople([]); setNote(""); setTournament(null); setSlug("")
    load()
  }
  const payCard = async (o: Order) => {
    setBusy(true)
    const res = await fetch("/api/placements/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: o.id }) })
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string }
    setBusy(false)
    if (j.ok && j.url) { window.location.href = j.url; return }
    setMsg({ ok: false, text: j.error ?? "Card payment didn't open." })
  }
  const cancel = async (o: Order) => {
    const r = await rpc("placement_order_cancel", { p_order: o.id, p_reason: "Cancelled by the sponsor" })
    setMsg(r.ok ? { ok: true, text: `${o.number} cancelled.` } : { ok: false, text: r.error ?? "" }); load()
  }

  return (
    <Card id="orders">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Buy placements</CardTitle>
        <CardDescription>
          Pay MAJH Events for time on streams and events. Streamers are paid their share only from what MAJH actually receives, after the
          placement has run on verified views. If an order draws no verified views, it runs again free once; then MAJH reviews it with you.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.entries(SCOPE).map(([k, v]) => (
            <button key={k} type="button" onClick={() => { setScope(k); setPeople([]); setQuote(null) }}
              className={`rounded-lg border p-3 text-left ${scope === k ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}>
              <p className="text-sm font-medium">{v.label}</p><p className="text-xs text-muted-foreground">{v.help}</p>
            </button>
          ))}
        </div>
        {scope === "event_night" ? (
          <div className="space-y-1">
            <Label htmlFor="po-t">Tournament link or slug</Label>
            <div className="flex gap-2"><Input id="po-t" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="https://majhevents.com/esports/tournaments/..." />
              <Button variant="outline" onClick={findTournament}>Find</Button></div>
            {tournament && <p className="text-sm">Event: <strong>{tournament.name}</strong></p>}
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="po-w">{scope === "streamer_month" ? "Streamer" : "Streamers"} (exact username or e-mail)</Label>
            <div className="flex gap-2"><Input id="po-w" value={who} onChange={(e) => setWho(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addPerson() }} />
              <Button variant="outline" onClick={addPerson}>Add</Button></div>
            <div className="flex flex-wrap gap-1">{people.map((p) => (
              <Badge key={p.id} variant="secondary" className="gap-1">{p.name}<button type="button" aria-label={`Remove ${p.name}`} onClick={() => setPeople((c) => c.filter((x) => x.id !== p.id))}>×</button></Badge>
            ))}</div>
          </div>
        )}
        {quote && (
          <div className="rounded-lg bg-muted/40 p-3 text-sm">
            <p>Minimum {money(quote.min_cents)}{scope !== "event_night" ? ` · suggested ${money(quote.suggested_cents)} from ${quote.viewer_hours_30d} verified viewer-hours in the last 30 days` : ""}.</p>
            {quote.streamers?.length > 0 && <p className="text-xs text-muted-foreground">{quote.streamers.map((s) => `${s.name}: ${s.viewer_hours_30d} viewer-hours${s.qualified ? ", qualified" : ""}`).join(" · ")}</p>}
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
          <div className="space-y-1"><Label htmlFor="po-p">Price (USD)</Label><Input id="po-p" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="po-n">Note for MAJH (optional)</Label><Textarea id="po-n" rows={1} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <Button onClick={create} disabled={busy}>Place order</Button>
        <Msg m={msg} />

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Your orders</h3>
          {orders?.length === 0 && <p className="text-sm text-muted-foreground">No orders yet.</p>}
          {orders?.map((o) => (
            <OrderCard key={o.id} o={o}>
              {o.status === "awaiting_payment" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => payCard(o)} disabled={busy}>Pay {money(o.price_cents)} by card</Button>
                    <Button size="sm" variant="ghost" onClick={() => cancel(o)}>Cancel order</Button>
                  </div>
                  {o.bank_instructions && <p className="text-xs text-muted-foreground">Bank transfer: {o.bank_instructions}</p>}
                </div>
              )}
            </OrderCard>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/* ------------------------------------------------------------------ the streamer's side */
type MyLine = { line_id: string; order: string; scope: string; status: string; sponsor: { id: string; name: string }; tournament: { id: string; name: string } | null
  starts_at: string; ends_at: string; share_bps: number; deal_source: string; paid_cents: number; placed: boolean; impressions: number | null; earning_cents: number | null
  assets: Array<{ id: string; kind: string; name: string }> }
type Earning = { id: string; amount_cents: number; status: string; available_at: string; credited_at: string | null; note: string }
type Board = { id: string; title: string | null; kind: string; is_owner: boolean; status: string }
const SLOTS: Record<string, Array<[string, string]>> = { logo: [["corner_bug", "Corner logo"], ["title_sponsor", "Presented by"]], banner: [["lower_third_banner", "Bottom banner"]] }

function PlaceLine({ line, boards, onDone }: { line: MyLine; boards: Board[]; onDone: (m: { ok: boolean; text: string }) => void }) {
  const [asset, setAsset] = useState(line.assets[0]?.id ?? "")
  const kind = line.assets.find((a) => a.id === asset)?.kind ?? "logo"
  const [slot, setSlot] = useState(SLOTS[kind]?.[0]?.[0] ?? "corner_bug")
  const [board, setBoard] = useState(boards[0]?.id ?? "")
  useEffect(() => { setSlot(SLOTS[kind]?.[0]?.[0] ?? "corner_bug") }, [kind])
  const event = line.scope === "event_night"
  if (line.assets.length === 0) return <p className="text-xs text-muted-foreground">The sponsor has no approved logo or banner yet. You'll be able to place it once one is approved.</p>
  if (!event && boards.length === 0) return <p className="text-xs text-muted-foreground">Make a <Link href="/dashboard/boards" className="underline">lower-thirds board</Link> first, then place it there.</p>
  const go = async () => {
    const r = await rpc("placement_order_place", { p_line: line.line_id, p_asset: asset, p_slot: slot, p_board: event ? null : board, p_seat: null })
    onDone(r.ok ? { ok: true, text: `${line.sponsor.name} is on your overlay. Your ${pct(line.share_bps)} share is settled on verified views when it ends.` } : { ok: false, text: r.error ?? "" })
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={asset} onChange={(e) => setAsset(e.target.value)} aria-label="Asset">
        {line.assets.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>)}
      </select>
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={slot} onChange={(e) => setSlot(e.target.value)} aria-label="Where">
        {(SLOTS[kind] ?? []).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {!event && (
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={board} onChange={(e) => setBoard(e.target.value)} aria-label="Board">
          {boards.map((b) => <option key={b.id} value={b.id}>{b.title ?? "Untitled board"}</option>)}
        </select>
      )}
      <Button size="sm" onClick={go}>Put it on {event ? "the event overlay" : "this board"}</Button>
      <p className="basis-full text-xs text-muted-foreground">
        MAJH labels it &quot;Paid partnership&quot; on your overlay and watch page. When you also stream to Twitch or YouTube, tick their own paid-promotion box for that stream too.
      </p>
    </div>
  )
}

export function MyPlacementOrders() {
  const [d, setD] = useState<{ lines: MyLine[]; earnings: Earning[]; totals: { pending_cents: number; credited_cents: number } } | null>(null)
  const [boards, setBoards] = useState<Board[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => {
    const supabase = createClient()
    const [{ data }, { data: b }] = await Promise.all([supabase.rpc("my_placement_lines"), supabase.rpc("my_overlay_boards")])
    setD(data as typeof d); setBoards(((b as Board[] | null) ?? []).filter((x) => x.is_owner && x.status !== "archived"))
  }, [])
  useEffect(() => { load() }, [load])
  if (!d) return null
  return (
    <div className="space-y-3">
      <div id="orders" className="space-y-2 rounded-lg border p-3">
        <p className="text-sm font-medium">Paid sponsorships on your streams</p>
        {d.lines.length === 0 && <p className="text-sm text-muted-foreground">None yet. When a sponsor pays MAJH for your streams or your event, it shows here for you to put up.</p>}
        {d.lines.map((l) => (
          <div key={l.line_id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <strong>{l.sponsor.name}</strong><Badge variant={(STATUS[l.status] ?? STATUS.settled).variant}>{(STATUS[l.status] ?? { label: l.status }).label}</Badge>
              <span className="text-muted-foreground">{SCOPE[l.scope]?.label}{l.tournament ? `: ${l.tournament.name}` : ""} · {day(l.starts_at)} to {day(l.ends_at)}</span>
              <span className="ml-auto text-muted-foreground">{pct(l.share_bps)} of {money(l.paid_cents)}{l.scope === "network_package" ? ", split by views" : ""}</span>
            </div>
            {l.impressions !== null && <p className="text-xs text-muted-foreground">{l.impressions} verified views · earned {money(l.earning_cents)}</p>}
            {!l.placed && ["paid", "delivering"].includes(l.status) && <PlaceLine line={l} boards={boards} onDone={(m) => { setMsg(m); load() }} />}
          </div>
        ))}
        <Msg m={msg} />
      </div>
      <div id="earnings" className="space-y-2 rounded-lg border p-3">
        <div className="flex flex-wrap items-center gap-4">
          <p className="text-sm font-medium">Your sponsorship earnings</p>
          <span className="text-sm">On the way: <strong>{money(d.totals.pending_cents)}</strong></span>
          <span className="text-sm">In your wallet: <strong>{money(d.totals.credited_cents)}</strong></span>
          <Link href="/dashboard/wallet" className="ml-auto text-sm underline">Wallet and withdrawals</Link>
        </div>
        {d.earnings.length === 0 && <p className="text-sm text-muted-foreground">Nothing earned yet.</p>}
        {d.earnings.map((e) => (
          <p key={e.id} className="text-sm">
            {money(e.amount_cents)} · {e.note} · <span className="text-muted-foreground">
              {e.status === "credited" ? `in your wallet since ${day(e.credited_at ?? e.available_at)}` : e.status === "pending" ? `reaches your wallet ${day(e.available_at)}` : "cancelled (refunded)"}</span>
          </p>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ platform admins */
type AdminData = { orders: Order[]; totals: { received_cents: number; related_party_cents: number; creator_pending_cents: number; creator_credited_cents: number }
  running: { paid_placements: { running: boolean }; pilot_sponsorship: { running: boolean } } }

function AdminOrderActions({ o, onDone }: { o: Order; onDone: (m: { ok: boolean; text: string }) => void }) {
  const [method, setMethod] = useState("bank_transfer")
  const [amount, setAmount] = useState((o.price_cents / 100).toFixed(2))
  const [ref, setRef] = useState("")
  const [reason, setReason] = useState("")
  const record = async () => {
    const r = await rpc("placement_order_record_payment", { p_order: o.id, p_method: method, p_amount_cents: Math.round(Number(amount) * 100), p_reference: ref })
    onDone(r.ok ? { ok: true, text: `${o.number} recorded as paid.` } : { ok: false, text: r.error ?? "" })
  }
  const settle = async () => {
    const r = await rpc("placement_order_settle_now", { p_order: o.id, p_reason: reason })
    onDone(r.ok ? { ok: true, text: `${o.number} settled.` } : { ok: false, text: r.error ?? "" })
  }
  const refund = async () => {
    const res = await fetch("/api/admin/placement-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refund", order: o.id, reason, reference: ref || null }) })
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string; error?: string }
    onDone(j.ok ? { ok: true, text: `${o.number} refunded.` } : { ok: false, text: j.error ?? say(j.reason) })
  }
  if (o.status === "awaiting_payment") {
    return (
      <div className="flex flex-wrap items-end gap-2">
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">
          <option value="bank_transfer">Bank transfer</option><option value="check">Check</option><option value="cash">Cash</option>
        </select>
        <Input className="w-28" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount received (USD)" />
        <Input className="w-48" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Bank reference" aria-label="Reference" />
        <Button size="sm" onClick={record}>Record payment received</Button>
      </div>
    )
  }
  if (["paid", "delivering", "needs_review", "settled", "refunding"].includes(o.status)) {
    return (
      <div className="flex flex-wrap items-end gap-2">
        <Input className="w-64" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" aria-label="Reason" />
        {o.method !== "square" && <Input className="w-44" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Refund reference" aria-label="Refund reference" />}
        {["paid", "delivering", "needs_review"].includes(o.status) && <Button size="sm" variant="outline" onClick={settle}>Settle now</Button>}
        <Button size="sm" variant="destructive" onClick={refund}>Refund{o.method === "square" ? " through Square" : ""}</Button>
      </div>
    )
  }
  return null
}

export function PlacementOrdersAdmin({ data }: { data: AdminData }) {
  const [d, setD] = useState(data)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const reload = async () => { const { data: x } = await createClient().rpc("placement_orders_admin"); if (x) setD(x as AdminData) }
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Sponsorship received</p><p className="text-2xl font-bold">{money(d.totals.received_cents)}</p></div>
        <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Related party (kept apart)</p><p className="text-2xl font-bold">{money(d.totals.related_party_cents)}</p></div>
        <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Streamer shares on the way</p><p className="text-2xl font-bold">{money(d.totals.creator_pending_cents)}</p></div>
        <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Streamer shares paid</p><p className="text-2xl font-bold">{money(d.totals.creator_credited_cents)}</p></div>
      </div>
      <p className="text-sm text-muted-foreground">
        Paid placements are {d.running.paid_placements?.running ? "on" : "off"}; the pilot sponsorship is {d.running.pilot_sponsorship?.running ? "on" : "off"}.
        Both are switches on the <Link href="/dashboard/admin/switchboard" className="underline">switchboard</Link>.
      </p>
      <Msg m={msg} />
      {d.orders.length === 0 && <p className="text-sm text-muted-foreground">No sponsorship orders yet.</p>}
      {d.orders.map((o) => (
        <OrderCard key={o.id} o={o}>
          <p className="text-xs text-muted-foreground">{o.sponsor.name}{o.payment_ref ? ` · ref ${o.payment_ref}` : ""}{o.processor_fee_cents !== null ? ` · Square fee ${money(o.processor_fee_cents)}` : ""}{o.note ? ` · "${o.note}"` : ""}</p>
          <AdminOrderActions o={o} onDone={(m) => { setMsg(m); reload() }} />
        </OrderCard>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ conversions (migration 249) */
type ConvStatus = { ok: boolean; has_key: boolean; created_at: string | null; last_used_at: string | null; conversions_30d: number; value_30d_cents: number; window_days: number }

export function ConversionTracking({ sponsorId, canManage }: { sponsorId: string; canManage: boolean }) {
  const [s, setS] = useState<ConvStatus | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => { const { data } = await createClient().rpc("sponsor_conversion_status", { p_sponsor: sponsorId }); setS(data as ConvStatus) }, [sponsorId])
  useEffect(() => { load() }, [load])
  if (!s?.ok) return null
  const make = async () => {
    if (s.has_key && !confirm("Make a new key? The old one stops working at once.")) return
    const r = await rpc("sponsor_conversion_key_new", { p_sponsor: sponsorId })
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "" }); return }
    setKey(String(r.data?.key)); setMsg({ ok: true, text: "Copy it now: MAJH keeps only a fingerprint and can't show it again." }); load()
  }
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Sales from your placements</CardTitle>
        <CardDescription>
          Every link from a MAJH overlay reaches your site with <code>majh_ref=</code> and a 7-letter code. When that visitor buys, your server tells MAJH,
          and the sale shows in your report. Up to {s.window_days} days after a placement ends. This is for your reporting only: MAJH takes no cut of these sales.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-4">
          <span>Last 30 days: <strong>{s.conversions_30d}</strong> sale{s.conversions_30d === 1 ? "" : "s"}, <strong>{money(s.value_30d_cents)}</strong></span>
          <span className="text-muted-foreground">{s.has_key ? `Key made ${day(s.created_at!)}${s.last_used_at ? `, last used ${day(s.last_used_at)}` : ", not used yet"}` : "No key yet"}</span>
        </div>
        {canManage && <Button size="sm" variant="outline" onClick={make}>{s.has_key ? "Make a new key" : "Make a conversion key"}</Button>}
        {key && <Input readOnly value={key} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" aria-label="Conversion key" />}
        <Msg m={msg} />
        <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">{`POST ${origin}/api/placements/conversion
Authorization: Bearer <your conversion key>
Content-Type: application/json

{ "majh_ref": "<code from the link>", "order_ref": "<your order number>", "value_cents": 4599 }`}</pre>
        <p className="text-xs text-muted-foreground">Send it from your server, never from the shopper's browser, so the key stays secret. Each order number counts once.</p>
      </CardContent>
    </Card>
  )
}
