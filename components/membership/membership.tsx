"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import QRCode from "qrcode"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

/*
  Memberships (migration 258). Everything here is read and written through the membership_* functions:
  - MembershipCatalog: programs and their tiers (membership_catalog), join a free tier (membership_join_free)
  - MyMembership: your member number as a card a venue can scan, your memberships, cancel / resume (my_membership)
  - MembershipAdmin: a business's program: tiers, prices, benefits, tax place; find a member, record an in-person payment,
    give a membership; members and payments (membership_admin and the *_set functions). Changes need a reason; all are logged.
*/

type Benefit = { kind: string; label: string; value_type: "percent" | "count" | "bool" | "cents"; per: string | null; value: number; note: string | null }
type Tier = {
  id: string; key: string; name: string; rank: number; kind: "free" | "paid"; description: string | null; color: string | null; active: boolean
  prices: Array<{ period: "month" | "year"; amount_cents: number }>; on_sale: boolean; benefits: Benefit[]
}
type Program = {
  id: string; key: string; name: string; description: string | null; scope: "network" | "business"; currency: string
  tax_jurisdiction: string | null; active: boolean; business: { id: string; name: string; slug: string } | null; tiers: Tier[]; honoured_at?: string[]; online_checkout?: boolean
}

// Buy or renew a tier online (migration 261): the server opens the program's card checkout for exactly the quoted total.
export function BuyOnline({ tier, currency, label }: { tier: Tier; currency: string; label?: string }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const buy = async (period: string) => {
    setBusy(period); setErr(null)
    const res = await fetch("/api/membership/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tier: tier.id, period }) })
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string }
    if (j.ok && j.url) { window.location.href = j.url; return }
    setBusy(null); setErr(j.error ?? "Checkout didn't open. Try again.")
  }
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        {tier.prices.map((pr) => (
          <Button key={pr.period} size="sm" disabled={!!busy} onClick={() => buy(pr.period)}>
            {busy === pr.period ? "Opening checkout…" : `${label ?? "Buy"} ${pr.period === "month" ? "1 month" : "1 year"}: ${money(pr.amount_cents, currency)}`}
          </Button>
        ))}
      </div>
      {err && <p className="text-xs text-destructive">{err}</p>}
      <p className="text-xs text-muted-foreground">Cancel any time; see <Link href="/refunds" className="underline">refunds and cancellations</Link>.</p>
    </div>
  )
}
type Res = { ok?: boolean; reason?: string; [k: string]: unknown }

async function rpc<T = Res>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, reason: error.message } as T
  return data as T
}

const REASONS: Record<string, string> = {
  sign_in: "Sign in first.", switched_off: "Memberships are switched off on MAJH right now.", not_found: "That membership or tier wasn't found.",
  not_free: "That tier isn't free.", already_member: "You already have a membership in this program. Cancel it first to change tier.",
  not_allowed: "Only the program's business owners or admins can do that.", not_a_network_program: "Only a network membership can be honoured by other businesses.", reason_required: "Write a short reason (5+ characters).",
  not_on_sale: "That tier has no price for that period yet.", amount_must_equal_total: "The amount must equal the total shown.",
  reference_required: "A card-terminal or bank payment needs its reference.", bad_method: "Pick how they paid.", no_such_person: "That person wasn't found.",
  has_paid_membership: "They have a paid membership running; a given membership would replace it. Wait until it ends.",
  end_in_past: "The end date must be in the future.", bad_value: "That value doesn't fit this benefit.", unknown_benefit: "Unknown benefit.",
  free_tier_has_no_price: "A free tier can't have a price.", bad_amount: "Enter an amount above zero.", stop_selling_first: "Remove its prices before making it free.",
  key_taken: "That short name is taken.", key_or_rank_taken: "That short name is taken in this program.", bad_values: "Check the values: short names use lowercase letters, numbers and dashes.",
  business_required: "Pick the business.", network_is_platform_only: "Only MAJH can make a program honoured at every venue.",
  currency_fixed_after_first_payment: "The currency can't change after the first payment.", unknown_tax_place: "Unknown tax place.",
  tax_refused: "The tax lookup refused this price. Check the program's tax place.", too_short: "Type at least 3 characters.", no_match: "No one matches that.",
}
export const reasonText = (r?: string) => (r && REASONS[r]) || r || "Something went wrong. Try again."

export const money = (cents: number, currency = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100)

export function benefitText(b: Benefit, currency = "USD") {
  if (b.value_type === "bool") return b.value ? b.label : null
  if (b.value_type === "percent") return `${b.label}: ${Number(b.value)}%`
  if (b.value_type === "cents") return `${b.label}: ${money(Number(b.value), currency)}`
  return `${b.label}: ${Number(b.value)}${b.per ? ` a ${b.per}` : ""}`
}

const priceLine = (t: Tier, currency: string) =>
  t.kind === "free" ? "Free" : t.prices.length ? t.prices.map((p) => `${money(p.amount_cents, currency)} a ${p.period}`).join(" or ") : "Price coming soon"

// ---------------------------------------------------------------- the public catalog
export function MembershipCatalog({ signedIn, program }: { signedIn: boolean; program?: string }) {
  const [programs, setPrograms] = useState<Program[] | null>(null)
  const [running, setRunning] = useState(true)
  const [mine, setMine] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => {
    const c = await rpc<{ ok: boolean; running: boolean; programs: Program[] }>("membership_catalog", program ? { p_program: program } : {})
    setPrograms(c.programs ?? []); setRunning(c.running !== false)
    if (signedIn) {
      const m = await rpc<{ ok: boolean; memberships?: Array<{ program: { id: string }; tier: { id: string } }> }>("my_membership")
      setMine(Object.fromEntries((m.memberships ?? []).map((x) => [x.program.id, x.tier.id])))
    }
  }, [signedIn, program])
  useEffect(() => { void load() }, [load])
  const join = async (tier: Tier) => {
    setBusy(tier.id); setNote(null)
    const r = await rpc("membership_join_free", { p_tier: tier.id })
    setBusy(null)
    setNote(r.ok ? `You're in. Your member number is ${String(r.member_number)}; find your card under My membership.` : reasonText(r.reason))
    void load()
  }
  if (!programs) return <p className="text-sm text-muted-foreground">Loading memberships…</p>
  if (!programs.length) return <p className="text-sm text-muted-foreground">No membership programs are open yet.</p>
  return (
    <div className="space-y-8">
      {!running && <p className="rounded-md border p-3 text-sm">Memberships are switched off on MAJH right now; you can still see the tiers.</p>}
      {note && <p className="rounded-md border p-3 text-sm">{note}</p>}
      {programs.map((p) => (
        <section key={p.id} className="space-y-3">
          <div>
            <h2 className="text-xl font-semibold">{p.name} {p.scope === "network" ? <Badge className="ml-1 align-middle">Every venue on MAJH</Badge> : <Badge variant="outline" className="ml-1 align-middle">{p.business?.name}</Badge>}</h2>
            {p.description && <p className="text-sm text-muted-foreground">{p.description}</p>}
            {p.scope === "network" && (p.honoured_at?.length ?? 0) > 0 && <p className="text-xs text-muted-foreground">Member benefits apply at: {p.honoured_at!.join(", ")}.</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {p.tiers.map((t) => {
              const have = mine[p.id] === t.id
              return (
                <Card key={t.id} className="flex flex-col" style={t.color ? { borderTop: `4px solid ${t.color}` } : undefined}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg">{t.name} {have && <Badge className="ml-1">Your tier</Badge>}</CardTitle>
                    <CardDescription>{priceLine(t, p.currency)}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3 text-sm">
                    {t.description && <p>{t.description}</p>}
                    {t.benefits.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-5">{t.benefits.map((b) => benefitText(b, p.currency)).filter(Boolean).map((x) => <li key={x}>{x}</li>)}</ul>
                    ) : t.kind === "paid" ? <p className="text-muted-foreground">Benefits are being set for this tier.</p> : null}
                    <div className="mt-auto">
                      {t.kind === "free" ? (
                        have ? <Button asChild variant="outline" size="sm"><Link href="/dashboard/membership">See my card</Link></Button>
                          : signedIn ? <Button size="sm" disabled={busy === t.id || !running || !!mine[p.id]} onClick={() => join(t)}>{mine[p.id] ? "You have another tier" : "Join free"}</Button>
                          : <Button asChild size="sm"><Link href="/auth/login?next=/membership">Sign in to join free</Link></Button>
                      ) : t.on_sale ? (
                        p.online_checkout && signedIn ? <BuyOnline tier={t} currency={p.currency} label={have ? "Renew" : "Buy"} />
                          : p.online_checkout ? <Button asChild size="sm"><Link href="/auth/login?next=/membership">Sign in to buy</Link></Button>
                          : <p className="text-xs text-muted-foreground">Pay at {p.business?.name}&apos;s counter with your member number.</p>
                      ) : <p className="text-xs text-muted-foreground">Not on sale yet.</p>}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- your card
type Mine = {
  ok: boolean; reason?: string; running: boolean; member_number: string; name: string
  memberships: Array<{ id: string; period: string; source: string; started_at: string; current_period_end: string | null; cancel_at_period_end: boolean; in_grace: boolean; grace_until: string | null
    program: { id: string; key: string; name: string; scope: string; currency: string; business: string | null }; tier: Tier }>
  history: Array<{ at: string; action: string; detail: Record<string, unknown> }>
}
const ACTION: Record<string, string> = { joined: "Joined", paid: "Paid", given: "Given a membership", replaced: "Changed tier", cancelled: "Ended",
  cancel_at_period_end: "Set to end", resumed: "Kept", expired: "Lapsed" }

export function MyMembership({ returned }: { returned?: "paid" | "pending" | null }) {
  const [m, setM] = useState<Mine | null>(null)
  const [online, setOnline] = useState<Record<string, { online: boolean; currency: string; tiers: Tier[] }>>({})
  const [qr, setQr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => {
    setM(await rpc<Mine>("my_membership"))
    const c = await rpc<{ programs?: Program[] }>("membership_catalog")
    setOnline(Object.fromEntries((c.programs ?? []).map((p) => [p.id, { online: !!p.online_checkout, currency: p.currency, tiers: p.tiers }])))
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (m?.member_number) void QRCode.toDataURL(m.member_number, { width: 240, margin: 1 }).then(setQr) }, [m?.member_number])
  if (!m) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!m.ok) return <p className="text-sm">{reasonText(m.reason)}</p>
  const act = async (fn: string, id: string) => { const r = await rpc(fn, { p_subscription: id }); setNote(r.ok ? null : reasonText(r.reason)); void load() }
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Your member card</CardTitle>
          <CardDescription>Show this at any MAJH venue or event, or say your number at the counter. It links your purchases, bookings and tournaments to you.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-6">
          {qr && <img src={qr} alt={`Member number ${m.member_number}`} className="h-40 w-40 rounded-md bg-white p-2" />}
          <div>
            <p className="text-sm text-muted-foreground">{m.name}</p>
            <p className="font-mono text-3xl font-bold tracking-widest">{m.member_number}</p>
          </div>
        </CardContent>
      </Card>
      {returned === "paid" && <p className="rounded-md border border-emerald-600 p-3 text-sm">Payment received. Your membership is active below.</p>}
      {returned === "pending" && <p className="rounded-md border p-3 text-sm">We&apos;re waiting for Square to confirm your payment. It usually takes a minute; this page shows it once it lands.</p>}
      {note && <p className="text-sm">{note}</p>}
      {m.memberships.length === 0 ? (
        <Card><CardContent className="py-6 text-sm">You don&apos;t have a membership yet. <Link href="/membership" className="underline">See the tiers</Link>; General is free.</CardContent></Card>
      ) : m.memberships.map((s) => (
        <Card key={s.id} style={s.tier.color ? { borderLeft: `4px solid ${s.tier.color}` } : undefined}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{s.program.name}: {s.tier.name} {s.source === "comp" && <Badge variant="outline" className="ml-1">Given</Badge>}</CardTitle>
            <CardDescription>
              {s.program.scope === "network" ? "Honoured at every venue on MAJH." : `At ${s.program.business}.`}{" "}
              {s.current_period_end
                ? s.cancel_at_period_end ? `Ends ${new Date(s.current_period_end).toLocaleDateString()}.`
                  : s.in_grace ? `Ended ${new Date(s.current_period_end).toLocaleDateString()}; renew by ${new Date(s.grace_until!).toLocaleDateString()} to keep it.`
                  : `Paid through ${new Date(s.current_period_end).toLocaleDateString()}. Renew at the counter.`
                : s.source === "comp" ? "No end date." : "Free, no end date."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {s.tier.benefits.length > 0 && <ul className="list-disc space-y-1 pl-5">{s.tier.benefits.map((b) => benefitText(b, s.program.currency)).filter(Boolean).map((x) => <li key={x}>{x}</li>)}</ul>}
            {s.source === "payment" && online[s.program.id]?.online && (() => { const t = online[s.program.id].tiers.find((x) => x.id === s.tier.id); return t && t.prices.length ? <BuyOnline tier={t} currency={online[s.program.id].currency} label="Renew" /> : null })()}
            {s.cancel_at_period_end
              ? <Button size="sm" variant="outline" onClick={() => act("membership_resume", s.id)}>Keep my membership</Button>
              : <Button size="sm" variant="outline" onClick={() => act("membership_cancel", s.id)}>{s.current_period_end ? "End at the end of this period" : "Leave this program"}</Button>}
          </CardContent>
        </Card>
      ))}
      {m.history.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
          <CardContent><ul className="space-y-1 text-sm">{m.history.map((h, i) => (
            <li key={i}>{new Date(h.at).toLocaleDateString()}: {ACTION[h.action] ?? h.action}{h.detail?.tier ? ` · ${String(h.detail.tier)}` : ""}</li>
          ))}</ul></CardContent>
        </Card>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- program admin
type AdminProgram = Program & {
  counts: { active: number; paid: number; free: number; given: number }
  members: Array<{ subscription: string; user_id: string; name: string; member_number: string; tier: string; period: string; source: string; current_period_end: string | null; cancel_at_period_end: boolean }>
  payments: Array<{ id: string; name: string; tier: string; period: string; total_cents: number; tax_cents: number; currency: string; method: string; paid_at: string; until: string; earned_cents: number }>
  benefit_kinds: Array<{ key: string; label: string; value_type: Benefit["value_type"]; per: string | null; description: string }>
  tax_places: Array<{ code: string; name: string }>
}
type Admin = { ok: boolean; reason?: string; programs: AdminProgram[]; platform_admin: boolean; businesses: Array<{ id: string; name: string }> | null }

export function MembershipAdmin() {
  const [a, setA] = useState<Admin | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => { const r = await rpc<Admin>("membership_admin"); setA(r); setSel((s) => s ?? r.programs?.[0]?.id ?? null) }, [])
  useEffect(() => { void load() }, [load])
  const call = useCallback(async (fn: string, args: Record<string, unknown>, done?: string) => {
    setNote(null)
    const r = await rpc(fn, args)
    setNote(r.ok ? (done ?? "Saved.") : reasonText(r.reason))
    await load()
    return r
  }, [load])
  if (!a) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!a.ok) return <p className="text-sm">{reasonText(a.reason)}</p>
  const p = a.programs.find((x) => x.id === sel) ?? null
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <label className="text-sm">Program
            <select className="mt-1 block rounded-md border bg-background px-2 py-2 text-sm" value={sel ?? ""} onChange={(e) => setSel(e.target.value || null)}>
              {a.programs.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.business?.name})</option>)}
              <option value="">+ New program</option>
            </select>
          </label>
          <label className="min-w-64 flex-1 text-sm">Reason for changes (kept in the log)
            <Input className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 2027 prices agreed with the team" />
          </label>
        </CardContent>
      </Card>
      {note && <p className="rounded-md border p-3 text-sm">{note}</p>}
      <Honours businesses={a.businesses ?? []} reason={reason} call={call} />
      {p ? <ProgramEditor p={p} reason={reason} call={call} platformAdmin={a.platform_admin} />
        : <NewProgram businesses={a.businesses ?? []} platformAdmin={a.platform_admin} reason={reason}
            onCreate={async (v) => { const r = await call("membership_program_set", { p_program: null, p_values: v, p_reason: reason }, "Program created."); if (r.ok) setSel(String(r.program)) }} />}
    </div>
  )
}

function NewProgram({ businesses, platformAdmin, reason, onCreate }: { businesses: Array<{ id: string; name: string }>; platformAdmin: boolean; reason: string; onCreate: (v: Record<string, unknown>) => void }) {
  const [v, setV] = useState({ business: businesses[0]?.id ?? "", key: "", name: "", currency: "USD", scope: "business", description: "" })
  if (!businesses.length) return <Card><CardContent className="py-6 text-sm">You don&apos;t run a business on MAJH yet, so there&apos;s no program to set up.</CardContent></Card>
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">New membership program</CardTitle>
        <CardDescription>A program belongs to one business. Its members are honoured at that business{platformAdmin ? " (or at every venue, for a MAJH network program)" : ""}.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Business<select className="mt-1 block w-full rounded-md border bg-background px-2 py-2" value={v.business} onChange={(e) => setV({ ...v, business: e.target.value })}>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label className="text-sm">Name<Input className="mt-1" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Club membership" /></label>
        <label className="text-sm">Short name (for links)<Input className="mt-1" value={v.key} onChange={(e) => setV({ ...v, key: e.target.value.toLowerCase() })} placeholder="my-venue-club" /></label>
        <label className="text-sm">Currency<Input className="mt-1" value={v.currency} maxLength={3} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} /></label>
        {platformAdmin && <label className="text-sm">Honoured<select className="mt-1 block w-full rounded-md border bg-background px-2 py-2" value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value })}><option value="business">At this business</option><option value="network">At every venue on MAJH</option></select></label>}
        <label className="text-sm sm:col-span-2">Description<Textarea className="mt-1" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
        <div><Button disabled={reason.trim().length < 5 || !v.name || !v.key} onClick={() => onCreate(v)}>Create program</Button>{reason.trim().length < 5 && <p className="mt-1 text-xs text-muted-foreground">Write a reason above first.</p>}</div>
      </CardContent>
    </Card>
  )
}

type Call = (fn: string, args: Record<string, unknown>, done?: string) => Promise<Res>

// A network membership (MAJH Membership) gives discounts only at businesses that choose to honour it: the discount comes out of their price.
function Honours({ businesses, reason, call }: { businesses: Array<{ id: string; name: string }>; reason: string; call: Call }) {
  const [rows, setRows] = useState<Array<{ business: { id: string; name: string }; programs: Array<{ id: string; name: string; own: boolean; honoured: boolean }> }>>([])
  const load = useCallback(async () => {
    const out = []
    for (const b of businesses) {
      const r = await rpc<{ ok: boolean; programs?: Array<{ id: string; name: string; own: boolean; honoured: boolean }> }>("membership_honours_for", { p_business: b.id })
      if (r.ok) out.push({ business: b, programs: r.programs ?? [] })
    }
    setRows(out)
  }, [businesses])
  useEffect(() => { void load() }, [load])
  const shown = rows.filter((r) => r.programs.some((p) => !p.own))
  if (!shown.length) return null
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Honour network memberships</CardTitle>
        <CardDescription>When your business honours a network membership, its members get their tier&apos;s discounts on your store and tournament prices. The discount comes out of your price; you can stop any time.</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {shown.map((r) => r.programs.filter((p) => !p.own).map((p) => (
          <div key={r.business.id + p.id} className="flex flex-wrap items-center gap-2">
            <span className="flex-1"><b>{r.business.name}</b> · {p.name} {p.honoured ? <Badge className="ml-1">Honoured</Badge> : <Badge variant="outline" className="ml-1">Not honoured</Badge>}</span>
            <Button size="sm" variant="outline" disabled={reason.trim().length < 5}
              onClick={() => call("membership_honour_set", { p_business: r.business.id, p_program: p.id, p_on: !p.honoured, p_reason: reason }, p.honoured ? "Stopped honouring." : "Now honoured.").then(() => load())}>
              {p.honoured ? "Stop honouring" : "Honour it"}</Button>
          </div>
        )))}
        {reason.trim().length < 5 && <p className="text-xs text-muted-foreground">Write a reason above to change this.</p>}
      </CardContent>
    </Card>
  )
}

function ProgramEditor({ p, reason, call, platformAdmin }: { p: AdminProgram; reason: string; call: Call; platformAdmin: boolean }) {
  const init = () => ({ name: p.name, description: p.description ?? "", tax_jurisdiction: p.tax_jurisdiction ?? "", currency: p.currency, scope: p.scope })
  const [v, setV] = useState(init)
  useEffect(() => { setV(init()) }, [p]) // eslint-disable-line react-hooks/exhaustive-deps
  const needReason = reason.trim().length < 5
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{p.name} <Badge variant="outline" className="ml-1">{p.scope === "network" ? "Every venue on MAJH" : `At ${p.business?.name}`}</Badge> {!p.active && <Badge variant="outline">Closed</Badge>}</CardTitle>
          <CardDescription>{p.counts.active} members: {p.counts.paid} paid, {p.counts.free} free, {p.counts.given} given. <Link href={`/membership?program=${p.key}`} className="underline">Public page</Link></CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Name<Input className="mt-1" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
          <label className="text-sm">Tax place (sales tax or VAT on member fees)
            <select className="mt-1 block w-full rounded-md border bg-background px-2 py-2" value={v.tax_jurisdiction} onChange={(e) => setV({ ...v, tax_jurisdiction: e.target.value })}>
              <option value="">None yet (no tax added)</option>{p.tax_places.map((j) => <option key={j.code} value={j.code}>{j.name} ({j.code})</option>)}
            </select></label>
          <label className="text-sm">Currency<Input className="mt-1" value={v.currency} maxLength={3} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} /></label>
          {platformAdmin && <label className="text-sm">Honoured<select className="mt-1 block w-full rounded-md border bg-background px-2 py-2" value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value as Program["scope"] })}><option value="business">At this business</option><option value="network">At every venue on MAJH</option></select></label>}
          <label className="text-sm sm:col-span-2">Description<Textarea className="mt-1" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button disabled={needReason} onClick={() => call("membership_program_set", { p_program: p.id, p_values: v, p_reason: reason })}>Save program</Button>
            <Button variant="outline" disabled={needReason} onClick={() => call("membership_program_set", { p_program: p.id, p_values: { active: !p.active }, p_reason: reason })}>{p.active ? "Close program" : "Reopen program"}</Button>
            {needReason && <span className="self-center text-xs text-muted-foreground">Write a reason above to save.</span>}
          </div>
        </CardContent>
      </Card>

      <CounterDesk p={p} call={call} reason={reason} />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Tiers, prices and benefits</CardTitle>
          <CardDescription>A paid tier is on sale once it has a price. A price change keeps the old one in the record; a benefit applies wherever this program is honoured.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {p.tiers.map((t) => <TierEditor key={t.id} t={t} p={p} reason={reason} call={call} />)}
          <NewTier p={p} reason={reason} call={call} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Members</CardTitle></CardHeader>
        <CardContent>
          {p.members.length === 0 ? <p className="text-sm text-muted-foreground">No members yet.</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted-foreground"><th className="py-1">Name</th><th>Number</th><th>Tier</th><th>How</th><th>Until</th></tr></thead>
              <tbody>{p.members.map((m) => (
                <tr key={m.subscription} className="border-t"><td className="py-1">{m.name}</td><td className="font-mono">{m.member_number}</td><td>{m.tier}</td>
                  <td>{m.source === "payment" ? `Paid (${m.period})` : m.source === "comp" ? "Given" : "Free"}</td>
                  <td>{m.current_period_end ? new Date(m.current_period_end).toLocaleDateString() : "-"}{m.cancel_at_period_end ? " (ending)" : ""}</td></tr>
              ))}</tbody></table></div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Payments</CardTitle>
          <CardDescription>Each payment is booked as unearned membership revenue and earned day by day over its period.</CardDescription></CardHeader>
        <CardContent>
          {p.payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments yet.</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted-foreground"><th className="py-1">Date</th><th>Member</th><th>Tier</th><th>Paid</th><th>Tax</th><th>How</th><th>Earned so far</th></tr></thead>
              <tbody>{p.payments.map((x) => (
                <tr key={x.id} className="border-t"><td className="py-1">{new Date(x.paid_at).toLocaleDateString()}</td><td>{x.name}</td><td>{x.tier} ({x.period})</td>
                  <td>{money(x.total_cents, x.currency)}</td><td>{money(x.tax_cents, x.currency)}</td><td>{x.method.replace("_", " ")}</td><td>{money(x.earned_cents, x.currency)}</td></tr>
              ))}</tbody></table></div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function CounterDesk({ p, call, reason }: { p: AdminProgram; call: Call; reason: string }) {
  const [q, setQ] = useState("")
  const [found, setFound] = useState<{ user_id: string; name: string; member_number: string; subscription: { tier: string; period: string; current_period_end: string | null } | null } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const sale = p.tiers.filter((t) => t.kind === "paid" && t.active && t.prices.length)
  const [tier, setTier] = useState("")
  const [period, setPeriod] = useState<"month" | "year">("month")
  const [method, setMethod] = useState("cash")
  const [ref, setRef] = useState("")
  const [quote, setQuote] = useState<{ ok: boolean; total_cents: number; tax_cents: number; currency: string; warnings: string[]; reason?: string } | null>(null)
  const [giveTier, setGiveTier] = useState("")
  const [giveUntil, setGiveUntil] = useState("")
  useEffect(() => {
    if (!tier) { setQuote(null); return }
    void rpc<typeof quote>("membership_quote", { p_tier: tier, p_period: period }).then(setQuote)
  }, [tier, period])
  const find = async () => {
    setMsg(null); setFound(null)
    const r = await rpc<{ found: boolean; reason?: string; user_id: string; name: string; member_number: string; subscription: { tier: string; period: string; current_period_end: string | null } | null }>("membership_find_member", { p_program: p.id, p_query: q })
    if (r.found) setFound(r); else setMsg(reasonText(r.reason))
  }
  const tierPrices = sale.find((t) => t.id === tier)?.prices ?? []
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">At the counter</CardTitle>
        <CardDescription>Find a person by member number (scan their card), exact username or e-mail. Then record what they paid in person, or give a membership.</CardDescription></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && find()} placeholder="M7K3P9XQ2 or username or e-mail" /><Button onClick={find}>Find</Button></div>
        {msg && <p>{msg}</p>}
        {found && (
          <div className="space-y-3 rounded-md border p-3">
            <p><b>{found.name}</b> · <span className="font-mono">{found.member_number}</span> · {found.subscription ? `${found.subscription.tier}${found.subscription.current_period_end ? ` until ${new Date(found.subscription.current_period_end).toLocaleDateString()}` : ""}` : "not a member of this program"}</p>
            {sale.length === 0 ? <p className="text-muted-foreground">No paid tier has a price yet, so nothing can be sold. Set prices below.</p> : (
              <div className="grid gap-2 sm:grid-cols-4">
                <select className="rounded-md border bg-background px-2 py-2" value={tier} onChange={(e) => { setTier(e.target.value); const pr = sale.find((t) => t.id === e.target.value)?.prices; if (pr?.length && !pr.some((x) => x.period === period)) setPeriod(pr[0].period) }}>
                  <option value="">Tier to sell</option>{sale.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                <select className="rounded-md border bg-background px-2 py-2" value={period} onChange={(e) => setPeriod(e.target.value as "month" | "year")}>
                  {tierPrices.map((x) => <option key={x.period} value={x.period}>{x.period === "month" ? "One month" : "One year"}</option>)}</select>
                <select className="rounded-md border bg-background px-2 py-2" value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="cash">Cash</option><option value="card_terminal">Card terminal</option><option value="bank_transfer">Bank transfer</option></select>
                <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={method === "cash" ? "Note (optional)" : "Receipt or reference"} />
              </div>
            )}
            {quote && (quote.ok ? (
              <div className="space-y-1">
                <p>Total to take: <b>{money(quote.total_cents, quote.currency)}</b>{quote.tax_cents ? ` (includes ${money(quote.tax_cents, quote.currency)} tax)` : ""}</p>
                {quote.warnings?.map((w) => <p key={w} className="text-xs text-muted-foreground">{w}</p>)}
                <Button onClick={() => call("membership_record_payment", { p_user: found.user_id, p_tier: tier, p_period: period, p_method: method, p_total_cents: quote.total_cents, p_reference: ref || null }, `Payment recorded for ${found.name}.`).then((r) => { if (r.ok) { setFound(null); setQ(""); setTier(""); setRef("") } })}>
                  I took {money(quote.total_cents, quote.currency)}: record it</Button>
              </div>
            ) : <p>{reasonText(quote.reason)}</p>)}
            <div className="grid gap-2 border-t pt-3 sm:grid-cols-3">
              <select className="rounded-md border bg-background px-2 py-2" value={giveTier} onChange={(e) => setGiveTier(e.target.value)}>
                <option value="">Give a membership (no payment)</option>{p.tiers.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <Input type="date" value={giveUntil} onChange={(e) => setGiveUntil(e.target.value)} title="Until (leave empty for no end)" />
              <Button variant="outline" disabled={!giveTier || reason.trim().length < 5}
                onClick={() => call("membership_grant", { p_user: found.user_id, p_tier: giveTier, p_until: giveUntil ? new Date(`${giveUntil}T23:59:59`).toISOString() : null, p_reason: reason }, `Membership given to ${found.name}.`)}>
                Give it</Button>
              {reason.trim().length < 5 && <p className="text-xs text-muted-foreground sm:col-span-3">Giving a membership needs a reason above (staff, prize, partner…).</p>}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function TierEditor({ t, p, reason, call }: { t: Tier; p: AdminProgram; reason: string; call: Call }) {
  const [v, setV] = useState({ name: t.name, description: t.description ?? "", color: t.color ?? "", rank: t.rank, kind: t.kind })
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [ben, setBen] = useState<Record<string, string>>({})
  useEffect(() => {
    setV({ name: t.name, description: t.description ?? "", color: t.color ?? "", rank: t.rank, kind: t.kind })
    setPrices(Object.fromEntries(["month", "year"].map((per) => [per, ((t.prices.find((x) => x.period === per)?.amount_cents ?? 0) / 100 || "").toString()])))
    setBen(Object.fromEntries(p.benefit_kinds.map((k) => [k.key, String(t.benefits.find((b) => b.kind === k.key)?.value ?? "")])))
  }, [t, p.benefit_kinds])
  const needReason = reason.trim().length < 5
  const savePrices = async () => {
    for (const per of ["month", "year"] as const) {
      const cur = t.prices.find((x) => x.period === per)?.amount_cents ?? null
      const next = prices[per] ? Math.round(Number(prices[per]) * 100) : null
      if (next !== cur) { const r = await call("membership_price_set", { p_tier: t.id, p_period: per, p_amount_cents: next, p_reason: reason }, "Prices saved."); if (!r.ok) return }
    }
  }
  const saveBenefits = async () => {
    for (const k of p.benefit_kinds) {
      const cur = t.benefits.find((b) => b.kind === k.key)?.value
      const raw = ben[k.key]
      const next = raw === "" || raw === undefined || (k.value_type === "bool" && raw === "0") ? null : Number(raw)
      if ((cur ?? null) !== next) { const r = await call("membership_benefit_set", { p_tier: t.id, p_kind: k.key, p_value: next, p_note: null, p_reason: reason }, "Benefits saved."); if (!r.ok) return }
    }
  }
  return (
    <div className="space-y-3 rounded-md border p-3" style={t.color ? { borderLeft: `4px solid ${t.color}` } : undefined}>
      <div className="flex flex-wrap items-center gap-2"><b>{t.name}</b><Badge variant="outline">{t.kind === "free" ? "Free" : t.on_sale ? "On sale" : "Not on sale"}</Badge>{!t.active && <Badge variant="outline">Hidden</Badge>}</div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="text-xs">Name<Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label className="text-xs">Order<Input type="number" value={v.rank} onChange={(e) => setV({ ...v, rank: Number(e.target.value) })} /></label>
        <label className="text-xs">Colour<Input value={v.color} onChange={(e) => setV({ ...v, color: e.target.value })} placeholder="#D4A72C" /></label>
        <label className="text-xs">Kind<select className="block w-full rounded-md border bg-background px-2 py-2 text-sm" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as Tier["kind"] })}><option value="paid">Paid</option><option value="free">Free</option></select></label>
        <label className="text-xs sm:col-span-4">Description<Input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={needReason} onClick={() => call("membership_tier_set", { p_program: p.id, p_tier: t.id, p_values: v, p_reason: reason })}>Save tier</Button>
        <Button size="sm" variant="outline" disabled={needReason} onClick={() => call("membership_tier_set", { p_program: p.id, p_tier: t.id, p_values: { active: !t.active }, p_reason: reason })}>{t.active ? "Hide tier" : "Show tier"}</Button>
      </div>
      {t.kind === "paid" && (
        <div className="grid gap-2 sm:grid-cols-3">
          {(["month", "year"] as const).map((per) => (
            <label key={per} className="text-xs">Price a {per} ({p.currency})<Input inputMode="decimal" value={prices[per] ?? ""} onChange={(e) => setPrices({ ...prices, [per]: e.target.value })} placeholder="empty = not sold" /></label>
          ))}
          <div className="self-end"><Button size="sm" variant="outline" disabled={needReason} onClick={savePrices}>Save prices</Button></div>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        {p.benefit_kinds.map((k) => (
          <label key={k.key} className="text-xs" title={k.description}>{k.label}{k.value_type === "percent" ? " (%)" : k.value_type === "count" && k.per ? ` (a ${k.per})` : ""}
            {k.value_type === "bool"
              ? <select className="block w-full rounded-md border bg-background px-2 py-2 text-sm" value={ben[k.key] === "1" ? "1" : "0"} onChange={(e) => setBen({ ...ben, [k.key]: e.target.value })}><option value="0">No</option><option value="1">Yes</option></select>
              : <Input inputMode="decimal" value={ben[k.key] ?? ""} onChange={(e) => setBen({ ...ben, [k.key]: e.target.value })} placeholder="none" />}
          </label>
        ))}
        <div className="self-end"><Button size="sm" variant="outline" disabled={needReason} onClick={saveBenefits}>Save benefits</Button></div>
      </div>
    </div>
  )
}

function NewTier({ p, reason, call }: { p: AdminProgram; reason: string; call: Call }) {
  const [v, setV] = useState({ key: "", name: "", kind: "paid" })
  return (
    <div className="grid gap-2 rounded-md border border-dashed p-3 sm:grid-cols-4">
      <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="New tier name" />
      <Input value={v.key} onChange={(e) => setV({ ...v, key: e.target.value.toLowerCase() })} placeholder="short-name" />
      <select className="rounded-md border bg-background px-2 py-2 text-sm" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="paid">Paid</option><option value="free">Free</option></select>
      <Button variant="outline" disabled={reason.trim().length < 5 || !v.name || !v.key} onClick={() => call("membership_tier_set", { p_program: p.id, p_tier: null, p_values: v, p_reason: reason }, "Tier added.").then((r) => { if (r.ok) setV({ key: "", name: "", kind: "paid" }) })}>Add tier</Button>
    </div>
  )
}
