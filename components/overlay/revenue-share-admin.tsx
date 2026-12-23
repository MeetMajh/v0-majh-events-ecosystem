"use client"

import { useState } from "react"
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
  const classify = async (id: string, cls: "external" | "house", name: string) => {
    const business = cls === "house" ? (biz[id] || home?.id) : null
    const reason = prompt(`Why is ${name} ${cls === "house" ? "a house sponsor (a MAJH business promoting itself)" : "an external sponsor"}? (at least 5 characters)`)
    if (!reason) return
    const r = await callRpc("sponsor_classify", { p_sponsor: id, p_class: cls, p_business: business ?? null, p_reason: reason })
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${name} classified.`); router.refresh() }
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
          <CardDescription>External sponsors pay MAJH, and streamers share it. A house sponsor is a MAJH business promoting itself: no money changes hands, so no share applies.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {sponsors.sponsors.length === 0 ? <p className="text-muted-foreground">No sponsor accounts yet.</p> : sponsors.sponsors.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
              <span className="font-medium">{s.name}</span>
              <Badge variant={s.sponsor_class === "house" ? "secondary" : "outline"}>{s.sponsor_class === "house" ? `House · ${s.business ?? "?"}` : "External"}</Badge>
              {s.status === "suspended" && <Badge variant="destructive">Suspended</Badge>}
              <span className="flex-1 text-xs text-muted-foreground">{s.members} {s.members === 1 ? "person" : "people"} · {s.assets} {s.assets === 1 ? "asset" : "assets"} · {s.live_placements} live</span>
              {s.sponsor_class === "house" ? (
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
