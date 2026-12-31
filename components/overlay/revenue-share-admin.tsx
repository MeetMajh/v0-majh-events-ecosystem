"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Flash, useFlash } from "@/components/overlay/board-controller"
import { callRpc, pct } from "@/lib/overlay-boards"
import { createClient } from "@/lib/supabase/client"

/*
  Streamer revenue share and sponsor classes (migrations 209-210). Every change is a new, dated version with a reason;
  each placement keeps the share it locked when it was made.
*/

type Policy = { id: number; enabled: boolean; minimum_bps: number; default_bps: number; effective_from: string; reason: string; set_by?: string }
export type ShareAdmin = {
  ok: boolean
  kinds: { key: string; label: string; basis: string; now: Policy | null; history: (Policy & { set_by: string })[] }[]
  overrides: { id: number; user_id: string; name: string; kind: string; share_bps: number; effective_from: string; reason: string; set_by: string }[]
}
export type SponsorAdmin = {
  ok: boolean
  sponsors: { id: string; name: string; sponsor_class: string; status: string; business: string | null; members: number; assets: number; live_placements: number }[]
  businesses: { id: string; name: string; home: boolean }[]
}

const toBps = (v: string) => Math.round(Number(v) * 100)
const validPct = (v: string) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100

function PolicyCard({ kind, flash }: { kind: ShareAdmin["kinds"][number]; flash: ReturnType<typeof useFlash> }) {
  const router = useRouter()
  const now = kind.now
  const [f, setF] = useState({ enabled: now?.enabled ?? true, min: String((now?.minimum_bps ?? 5000) / 100), def: String((now?.default_bps ?? 5000) / 100), from: "", reason: "" })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!validPct(f.min) || !validPct(f.def)) { flash.err("Rates are between 0 and 100."); return }
    setBusy(true)
    const r = await callRpc("revenue_share_policy_set", { p_kind: kind.key, p_enabled: f.enabled, p_minimum_bps: toBps(f.min), p_default_bps: toBps(f.def),
      p_reason: f.reason, p_effective_from: f.from ? new Date(f.from).toISOString() : null })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${kind.label}: new policy saved.`); setF({ ...f, reason: "", from: "" }); router.refresh() }
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{kind.label}</CardTitle>
        <CardDescription>Share of: {kind.basis}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {now ? (
          <p>In force since {new Date(now.effective_from).toLocaleDateString()}: <b>{now.enabled ? "on" : "off"}</b>,
            minimum <b>{pct(now.minimum_bps)}</b>, default <b>{pct(now.default_bps)}</b>.</p>
        ) : <p className="text-muted-foreground">No policy yet.</p>}
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"><span>Sharing on</span>
            <Switch checked={f.enabled} onCheckedChange={(v) => setF({ ...f, enabled: v })} /></label>
          <div><Label className="text-xs">Minimum %</Label><Input inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></div>
          <div><Label className="text-xs">Default %</Label><Input inputMode="decimal" value={f.def} onChange={(e) => setF({ ...f, def: e.target.value })} /></div>
          <div><Label className="text-xs">Starts (empty = now)</Label><Input type="datetime-local" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        </div>
        <div className="flex gap-2">
          <Input placeholder="Why (kept with the policy, at least 5 characters)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <Button type="button" disabled={busy || f.reason.trim().length < 5} onClick={save}>Save new version</Button>
        </div>
        <details>
          <summary className="cursor-pointer text-muted-foreground">History ({kind.history.length})</summary>
          <div className="mt-2 space-y-1">
            {kind.history.map((h) => (
              <p key={h.id} className="rounded border px-2 py-1 text-xs">
                {new Date(h.effective_from).toLocaleString()} · {h.enabled ? "on" : "off"} · min {pct(h.minimum_bps)} · default {pct(h.default_bps)} · {h.set_by}: {h.reason}
              </p>
            ))}
          </div>
        </details>
      </CardContent>
    </Card>
  )
}

export function RevenueShareAdmin({ shares, sponsors }: { shares: ShareAdmin; sponsors: SponsorAdmin }) {
  const router = useRouter()
  const flash = useFlash()
  const [o, setO] = useState({ who: "", kind: shares.kinds[0]?.key ?? "sponsor_placement", rate: "", reason: "" })
  const [busy, setBusy] = useState(false)
  const home = sponsors.businesses.find((b) => b.home)
  const [biz, setBiz] = useState<Record<string, string>>({})

  const addOverride = async () => {
    if (!validPct(o.rate)) { flash.err("Rates are between 0 and 100."); return }
    setBusy(true)
    const { data } = await createClient().rpc("overlay_find_person", { p_query: o.who })
    const f = (data ?? {}) as { found?: boolean; user_id?: string; name?: string }
    if (!f.found || !f.user_id) { setBusy(false); flash.err("No MAJH account has that exact username or e-mail."); return }
    const r = await callRpc("revenue_share_override_set", { p_user: f.user_id, p_kind: o.kind, p_share_bps: toBps(o.rate), p_reason: o.reason })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${f.name} now gets ${o.rate}% on new placements.`); setO({ ...o, who: "", rate: "", reason: "" }); router.refresh() }
  }
  const endOverride = async (user: string, kind: string, name: string) => {
    const reason = prompt(`Why does ${name} go back to the default rate? (at least 5 characters)`)
    if (!reason) return
    const r = await callRpc("revenue_share_override_set", { p_user: user, p_kind: kind, p_share_bps: null, p_reason: reason })
    if (!r.ok) flash.err(r.error!); else router.refresh()
  }
  const classify = async (id: string, cls: "external" | "house" | "related_party", name: string) => {
    const business = cls === "house" ? (biz[id] || home?.id) : null
    const what = cls === "house" ? "a house sponsor (a MAJH business promoting itself)" : cls === "related_party" ? "a related party (someone tied to MAJH, such as the founder, paying for placements)" : "an external sponsor"
    const reason = prompt(`Why is ${name} ${what}? (at least 5 characters)`)
    if (!reason) return
    const r = await callRpc("sponsor_classify", { p_sponsor: id, p_class: cls, p_business: business ?? null, p_reason: reason })
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${name} classified.`); router.refresh() }
  }

  const setBroughtBy = async (id: string, name: string) => {
    const who = prompt(`Who brought ${name}? Their exact MAJH username or e-mail (leave empty to clear).`)
    if (who === null) return
    let user: string | null = null
    if (who.trim()) {
      const { data } = await createClient().rpc("overlay_find_person", { p_query: who.trim() })
      const f = (data ?? {}) as { found?: boolean; user_id?: string }
      if (!f.found || !f.user_id) { flash.err("No MAJH account has that exact username or e-mail."); return }
      user = f.user_id
    }
    const reason = prompt("Why? (at least 5 characters; kept on the sponsor)")
    if (!reason) return
    const r = await callRpc("sponsor_relationship_set", { p_sponsor: id, p_user: user, p_until: null, p_reason: reason })
    if (!r.ok) flash.err(r.error!); else { flash.ok(user ? `${name} is now marked as brought by that streamer (85% on their streams).` : `${name} no longer belongs to a streamer.`); router.refresh() }
  }

  return (
    <div className="space-y-4">
      <Flash msg={flash.msg} />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Streamer share, by kind of revenue</h2>
        <p className="text-sm text-muted-foreground">
          The default is what every streamer gets; nobody can be set below the minimum. Engagement is never money: a share is paid only on sponsorship or
          commission MAJH has actually received. Each placement locks the rate in force when it is made, so a change here only affects new placements.
        </p>
        <div className="grid gap-3 lg:grid-cols-2">
          {shares.kinds.map((k) => <PolicyCard key={k.key} kind={k} flash={flash} />)}
        </div>
      </section>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Higher rates for one person</CardTitle>
          <CardDescription>For a negotiated deal. Never below the minimum; if the minimum later rises above it, the minimum applies.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {shares.overrides.length === 0 ? <p className="text-muted-foreground">Nobody has their own rate.</p> : shares.overrides.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
              <span className="font-medium">{v.name}</span>
              <Badge variant="outline">{shares.kinds.find((k) => k.key === v.kind)?.label ?? v.kind}</Badge>
              <span>{pct(v.share_bps)}</span>
              <span className="flex-1 truncate text-xs text-muted-foreground">since {new Date(v.effective_from).toLocaleDateString()} · {v.set_by}: {v.reason}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => endOverride(v.user_id, v.kind, v.name)}>Back to default</Button>
            </div>
          ))}
          <div className="grid gap-2 sm:grid-cols-4">
            <Input placeholder="Exact username or e-mail" value={o.who} onChange={(e) => setO({ ...o, who: e.target.value })} />
            <select className="h-9 rounded-md border bg-background px-2" value={o.kind} onChange={(e) => setO({ ...o, kind: e.target.value })}>
              {shares.kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
            <Input inputMode="decimal" placeholder="Rate %" value={o.rate} onChange={(e) => setO({ ...o, rate: e.target.value })} />
            <Input placeholder="Why" value={o.reason} onChange={(e) => setO({ ...o, reason: e.target.value })} />
          </div>
          <Button type="button" disabled={busy || o.who.trim().length < 3 || o.reason.trim().length < 5} onClick={addOverride}>Give this rate</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Sponsor classes</CardTitle>
          <CardDescription>External sponsors pay MAJH, and streamers share it. A related party (such as the founder paying as pilot sponsor) also pays real shares, but stays out of traction figures. A house sponsor is a MAJH business promoting itself: no money changes hands, so no share applies. A sponsor a streamer brought pays that streamer 85%.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {sponsors.sponsors.length === 0 ? <p className="text-muted-foreground">No sponsor accounts yet.</p> : sponsors.sponsors.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
              <span className="font-medium">{s.name}</span>
              <Badge variant={s.sponsor_class === "house" ? "secondary" : "outline"}>{s.sponsor_class === "house" ? `House · ${s.business ?? "?"}` : s.sponsor_class === "related_party" ? "Related party" : "External"}</Badge>
              {s.status === "suspended" && <Badge variant="destructive">Suspended</Badge>}
              <span className="flex-1 text-xs text-muted-foreground">{s.members} {s.members === 1 ? "person" : "people"} · {s.assets} {s.assets === 1 ? "asset" : "assets"} · {s.live_placements} live</span>
              {s.sponsor_class !== "house" && <Button type="button" size="sm" variant="ghost" onClick={() => setBroughtBy(s.id, s.name)}>Brought by…</Button>}
              {s.sponsor_class !== "related_party" && s.sponsor_class !== "house" && (
                <Button type="button" size="sm" variant="ghost" onClick={() => classify(s.id, "related_party", s.name)}>Related party</Button>
              )}
              {s.sponsor_class !== "external" ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => classify(s.id, "external", s.name)}>Make external</Button>
              ) : (
                <span className="flex items-center gap-1">
                  <select className="h-8 rounded-md border bg-background px-2 text-xs" value={biz[s.id] ?? home?.id ?? ""} onChange={(e) => setBiz({ ...biz, [s.id]: e.target.value })}>
                    {sponsors.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <Button type="button" size="sm" variant="ghost" onClick={() => classify(s.id, "house", s.name)}>Make house</Button>
                </span>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

type MonetizationAdmin = {
  qualification: Array<{ id: number; effective_from: string; enforced: boolean; window_days: number; min_streams: number; min_stream_minutes: number;
    min_hours: number; min_avg_viewers: number; verified_view_seconds: number; min_brand_safe_replays: number; reason: string }>
  minimums: Array<{ id: number; scope: string; min_cents: number; effective_from: string; reason: string }>
  founding_bonus: { running: boolean; terms: { amount_cents: number; max_streamers: number; budget_cents: number; days_after_start: number } | null }
  relationships: Array<{ sponsor: string; class: string; sourced_by: string | null; sourced_until: string | null; note: string | null }>
}
const usd = (c: number) => `$${(c / 100).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const SCOPE: Record<string, string> = { streamer_month: "One streamer, 30 days", event_night: "One event night", network_package: "Network package" }

/* Qualification threshold, minimum prices and the Founding Streamer bonus (migration 243). New versions only; nothing is edited. */
export function MonetizationPolicyAdmin({ data }: { data: MonetizationAdmin }) {
  const router = useRouter()
  const flash = useFlash()
  const q = data.qualification[0]
  const current = new Map<string, MonetizationAdmin["minimums"][number]>()
  for (const m of data.minimums) if (!current.has(m.scope) && new Date(m.effective_from) <= new Date()) current.set(m.scope, m)
  const toggleEnforced = async () => {
    const reason = prompt(q.enforced ? "Why stop enforcing the threshold? (at least 5 characters)" : "Why start enforcing the threshold now? For example: the pilot has ended. (at least 5 characters)")
    if (!reason) return
    const r = await callRpc("streamer_qualification_policy_set", { p_values: { enforced: !q.enforced }, p_reason: reason, p_effective_from: null })
    if (!r.ok) flash.err(r.error!); else { flash.ok(q.enforced ? "Threshold no longer enforced." : "Threshold enforced from now."); router.refresh() }
  }
  const changeMinimum = async (scope: string) => {
    const v = prompt(`New minimum for "${SCOPE[scope]}" in dollars`)
    if (!v || !Number.isFinite(Number(v)) || Number(v) < 0) return
    const reason = prompt("Why? (at least 5 characters)")
    if (!reason) return
    const r = await callRpc("placement_price_minimum_set", { p_scope: scope, p_min_cents: Math.round(Number(v) * 100), p_reason: reason })
    if (!r.ok) flash.err(r.error!); else { flash.ok("Minimum changed from now on."); router.refresh() }
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Who MAJH sells for, and for how much</CardTitle>
        <CardDescription>Founder decisions of 2026-12-30: qualify, then 50%. The threshold, prices and bonus are dated versions; change them here with a reason.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Flash msg={flash.msg} />
        {q && (
          <div className="rounded-md border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Qualification threshold</span>
              <Badge variant={q.enforced ? "default" : "outline"}>{q.enforced ? "Enforced" : "Pilot: not enforced"}</Badge>
              <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={toggleEnforced}>{q.enforced ? "Stop enforcing" : "Start enforcing"}</Button>
            </div>
            <p className="mt-1 text-muted-foreground">
              In the last {q.window_days} days on MAJH: {q.min_streams}+ streams of {q.min_stream_minutes}+ minutes, {Number(q.min_hours)}+ hours,
              {" "}{Number(q.min_avg_viewers)} average viewers watching at once (a viewer counts after {Math.round(q.verified_view_seconds / 60)} minutes), {q.min_brand_safe_replays} brand-safe replay.
            </p>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.keys(SCOPE).map((k) => (
            <div key={k} className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Minimum sale: {SCOPE[k]}</p>
              <p className="text-xl font-semibold">{current.get(k) ? usd(current.get(k)!.min_cents) : "—"}</p>
              <Button type="button" size="sm" variant="ghost" className="-ml-2" onClick={() => changeMinimum(k)}>Change</Button>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Every paid placement order must charge at least these (see Sponsorship orders).</p>
        {data.founding_bonus.terms && (
          <div className="rounded-md border p-3">
            <div className="flex items-center gap-2"><span className="font-medium">Founding Streamer bonus</span>
              <Badge variant={data.founding_bonus.running ? "default" : "outline"}>{data.founding_bonus.running ? "On" : "Off"}</Badge></div>
            <p className="mt-1 text-muted-foreground">
              {usd(data.founding_bonus.terms.amount_cents)} once to each of the first {data.founding_bonus.terms.max_streamers} streamers to qualify, from a {usd(data.founding_bonus.terms.budget_cents)} budget,
              for {data.founding_bonus.terms.days_after_start} days after it&apos;s switched on. Switch it on in the switchboard only once the budget is set aside.
              Once on, it pays itself every 10 minutes into each qualifying streamer&apos;s wallet and books it as a marketing cost.
            </p>
            <FoundingBonusAwards />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

type BonusAdmin = { ok: boolean; terms: { awarded: number; spots_left: number; terms: { starts_at: string | null; ends_at: string | null } | null }
  awards: Array<{ user: string; name: string | null; amount_cents: number; credited_at: string }> }

/* Who has been paid the Founding Streamer bonus (founding_bonus_admin, migration 250). */
function FoundingBonusAwards() {
  const [d, setD] = useState<BonusAdmin | null>(null)
  useEffect(() => { createClient().rpc("founding_bonus_admin").then(({ data }) => setD(data as BonusAdmin)) }, [])
  if (!d?.ok) return null
  const t = d.terms.terms
  return (
    <div className="mt-2 space-y-1 text-xs">
      <p>{d.terms.awarded} paid · {d.terms.spots_left} left{t?.starts_at ? ` · started ${new Date(t.starts_at).toLocaleDateString()}, ends ${t.ends_at ? new Date(t.ends_at).toLocaleDateString() : "-"}` : " · not started"}</p>
      {d.awards.map((a) => <p key={a.user} className="text-muted-foreground">{a.name ?? "Streamer"} · {usd(a.amount_cents)} · {new Date(a.credited_at).toLocaleDateString()}</p>)}
    </div>
  )
}
