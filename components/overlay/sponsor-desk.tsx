"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Flash, useFlash } from "@/components/overlay/board-controller"
import { callRpc, pct, shortLink } from "@/lib/overlay-boards"
import { createClient } from "@/lib/supabase/client"

/* Sponsor accounts (migration 204): report, assets with review status, invited partners, team, profile. */

export type Sponsor = { id: string; name: string; slug: string; logo_url: string | null; website_url: string | null; description: string | null; status: string; role: string; sponsor_class?: "external" | "house" | "related_party" }
type Asset = { id: string; kind: string; name: string; image_url: string | null; headline: string | null; cta_label: string | null; destination_url: string | null;
  availability: string; review_status: string; review_note: string | null; status: string; live_placements: number; partners: { user_id: string; name: string }[] }
type ReportRow = { id: string; short_code: string; status: string; live: boolean; slot: string; seat: number | null; context: string; asset: string; sponsor: string;
  placed_by: string; impressions: number; viewers: number; air_minutes: number; clicks: number; shortlink_clicks: number; onsite_clicks: number;
  conversions: number; value_cents: number; ctr: number | null; starts_at: string; ends_at: string | null;
  share_status: "locked" | "sharing_off" | "house_sponsor" | null; share_bps: number | null; demo: boolean }
export type Report = { ok: boolean; reason?: string; from: string; to: string; include_demo: boolean; demo_events_excluded: number; sponsor_class: string | null;
  totals: { impressions: number; air_minutes: number; clicks: number; shortlink_clicks: number; conversions: number; value_cents: number; viewers: number; ctr: number | null };
  placements: ReportRow[]; daily: { day: string; impressions: number; clicks: number; air_minutes: number }[] }

const SLOT: Record<string, string> = { seat_badge: "Seat bar logo", title_sponsor: "Presented by", corner_bug: "Corner logo", lower_third_banner: "Bottom banner" }
const REVIEW: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Waiting for review", variant: "secondary" }, approved: { label: "Approved", variant: "default" }, rejected: { label: "Rejected", variant: "destructive" },
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

function csv(report: Report) {
  const head = ["placement", "short_link", "where", "slot", "seat", "asset", "placed_by", "status", "air_minutes", "impressions", "viewers", "onsite_clicks", "shortlink_clicks", "ctr_percent", "conversions", "value_usd", "streamer_share", "demo"]
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`
  const lines = report.placements.map((p) => [p.id, shortLink(p.short_code), p.context, SLOT[p.slot] ?? p.slot, p.seat ?? "", p.asset, p.placed_by, p.status,
    p.air_minutes, p.impressions, p.viewers, p.onsite_clicks, p.shortlink_clicks, p.ctr ?? "", p.conversions, (p.value_cents / 100).toFixed(2), shareLabel(p), p.demo ? "yes" : "no"].map(esc).join(","))
  return [head.join(","), ...lines].join("\n")
}

function shareLabel(p: Pick<ReportRow, "share_status" | "share_bps">) {
  if (p.share_status === "house_sponsor") return "House: no share"
  if (p.share_status === "sharing_off") return "Sharing off"
  if (p.share_status === "locked") return `${pct(p.share_bps)} to streamer`
  return "Not set"
}

export function ReportView({ report, title, onRange }: { report: Report | null; title: string; onRange: (from: string, to: string, includeDemo: boolean) => void }) {
  const [from, setFrom] = useState(report?.from ?? "")
  const [to, setTo] = useState(report?.to ?? "")
  const [demo, setDemo] = useState(false)
  useEffect(() => { if (report) { setFrom(report.from); setTo(report.to) } }, [report])
  const maxDay = useMemo(() => Math.max(1, ...(report?.daily ?? []).map((d) => d.air_minutes)), [report])
  if (!report) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!report.ok) return <p className="text-sm text-destructive">This report isn't available to you.</p>
  const t = report.totals
  const download = () => {
    const blob = new Blob([csv(report)], { type: "text/csv" })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = `${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${report.from}-to-${report.to}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <div><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={demo} onChange={(e) => { setDemo(e.target.checked); onRange(from, to, e.target.checked) }} />Include demo boards</label>
        <Button type="button" variant="outline" disabled={!from || !to || from > to} onClick={() => onRange(from, to, demo)}>Show</Button>
        <span className="flex-1" />
        <Button type="button" variant="outline" disabled={report.placements.length === 0} onClick={download}>Download CSV</Button>
      </div>
      {report.sponsor_class === "house" && (
        <p className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
          House sponsor: a MAJH business promoting itself. These numbers measure reach; no sponsorship money changes hands, so there is nothing to share or invoice.
        </p>
      )}
      {!report.include_demo && report.demo_events_excluded > 0 && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          {report.demo_events_excluded} events from demo boards are left out of these numbers. Tick &quot;Include demo boards&quot; to see them.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Minutes on air" value={t.air_minutes.toLocaleString()} hint="While an overlay showed it in OBS" />
        <Stat label="Impressions on MAJH" value={t.impressions.toLocaleString()} hint={`${t.viewers.toLocaleString()} different viewers`} />
        <Stat label="Clicks on MAJH" value={(t.clicks - t.shortlink_clicks).toLocaleString()} hint={t.ctr !== null ? `${t.ctr}% of impressions` : "No impressions yet"} />
        <Stat label="Short-link visits" value={t.shortlink_clicks.toLocaleString()} hint="Viewers who typed the link from YouTube, Twitch or the room" />
        <Stat label="Sales" value={t.conversions.toLocaleString()} hint={t.conversions ? `$${(t.value_cents / 100).toFixed(2)}` : "Counted once checkout from the overlay opens"} />
      </div>
      {report.daily.length > 0 && (
        <div className="rounded-lg border p-3">
          <p className="mb-2 text-xs text-muted-foreground">Minutes on air per day</p>
          <div className="flex h-24 items-end gap-1">
            {report.daily.map((d) => (
              <div key={d.day} className="flex-1 rounded-t bg-primary/70" style={{ height: `${Math.max(4, (d.air_minutes / maxDay) * 100)}%` }}
                   title={`${d.day}: ${d.air_minutes} min on air, ${d.impressions} impressions, ${d.clicks} clicks`} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground"><span>{report.daily[0].day}</span><span>{report.daily[report.daily.length - 1].day}</span></div>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr><th className="p-2">Where</th><th className="p-2">Asset</th><th className="p-2">Placed by</th><th className="p-2 text-right">On air (min)</th>
              <th className="p-2 text-right">Impressions</th><th className="p-2 text-right">Clicks</th><th className="p-2 text-right">Short link</th><th className="p-2">Streamer share</th><th className="p-2">Status</th></tr>
          </thead>
          <tbody>
            {report.placements.length === 0 ? (
              <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">No placements yet.</td></tr>
            ) : report.placements.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="p-2"><p className="font-medium">{p.context}</p><p className="text-xs text-muted-foreground">{SLOT[p.slot] ?? p.slot}{p.seat ? ` · seat ${p.seat}` : ""}</p></td>
                <td className="p-2">{p.asset}<p className="text-xs text-muted-foreground">{shortLink(p.short_code)}</p></td>
                <td className="p-2">{p.placed_by}</td>
                <td className="p-2 text-right tabular-nums">{p.air_minutes}</td>
                <td className="p-2 text-right tabular-nums">{p.impressions}</td>
                <td className="p-2 text-right tabular-nums">{p.onsite_clicks}{p.ctr !== null ? <span className="text-xs text-muted-foreground"> ({p.ctr}%)</span> : null}</td>
                <td className="p-2 text-right tabular-nums">{p.shortlink_clicks}</td>
                <td className="p-2 text-xs">{shareLabel(p)}</td>
                <td className="p-2">{p.demo && <Badge variant="outline" className="mr-1">Demo</Badge>}<Badge variant={p.live ? "default" : "secondary"}>{p.live ? "Live" : p.status === "ended" ? "Ended" : p.status === "paused" ? "Paused" : "Not live"}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Minutes on air are counted in 30-second steps while an overlay showing the asset is open. Impressions and clicks count once per viewer
        (30 minutes and 10 seconds apart). Viewers on YouTube or Twitch are counted by those platforms, not here; MAJH never adds the two together.
      </p>
    </div>
  )
}

function AssetForm({ sponsorId, asset, onSaved, flash }: { sponsorId: string; asset?: Asset; onSaved: () => void; flash: ReturnType<typeof useFlash> }) {
  const [f, setF] = useState({ kind: asset?.kind ?? "logo", name: asset?.name ?? "", image_url: asset?.image_url ?? "", headline: asset?.headline ?? "",
    cta_label: asset?.cta_label ?? "", destination_url: asset?.destination_url ?? "", availability: asset?.availability ?? "invited" })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const r = await callRpc("sponsor_asset_save", { p_sponsor: sponsorId, p_asset: asset?.id ?? null, p_patch: f })
    setBusy(false)
    if (!r.ok) { flash.err(r.error!); return }
    flash.ok(r.data?.review_status === "pending" ? "Saved. MAJH reviews it before it can go on a stream." : "Saved.")
    onSaved()
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div><Label className="text-xs">Type</Label>
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={f.kind} disabled={!!asset} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <option value="logo">Logo (seat bars, title, corner)</option><option value="banner">Banner with a headline (bottom of the screen)</option>
        </select></div>
      <div><Label className="text-xs">Name (for you)</Label><Input className="mt-1" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="sm:col-span-2"><Label className="text-xs">Image link (https://…, PNG with a transparent background works best){f.kind === "logo" ? "" : " - optional"}</Label>
        <Input className="mt-1" value={f.image_url} placeholder="https://" onChange={(e) => setF({ ...f, image_url: e.target.value })} /></div>
      {f.kind === "banner" && <>
        <div><Label className="text-xs">Headline (up to 90 characters)</Label><Input className="mt-1" maxLength={90} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} /></div>
        <div><Label className="text-xs">Button words (up to 30)</Label><Input className="mt-1" maxLength={30} value={f.cta_label} placeholder="e.g. Shop now" onChange={(e) => setF({ ...f, cta_label: e.target.value })} /></div>
      </>}
      <div className="sm:col-span-2"><Label className="text-xs">Where the short link sends viewers (https://…)</Label>
        <Input className="mt-1" value={f.destination_url} placeholder="Your website if left empty" onChange={(e) => setF({ ...f, destination_url: e.target.value })} /></div>
      <div className="sm:col-span-2"><Label className="text-xs">Who may put it on their stream</Label>
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={f.availability} onChange={(e) => setF({ ...f, availability: e.target.value })}>
          <option value="invited">Only streamers and organisers I invite</option><option value="open">Any MAJH streamer or organiser</option>
        </select></div>
      <Button type="button" className="sm:col-span-2" disabled={busy} onClick={save}>{asset ? "Save changes" : "Add asset"}</Button>
    </div>
  )
}

function PartnerAdd({ asset, onDone, flash }: { asset: Asset; onDone: () => void; flash: ReturnType<typeof useFlash> }) {
  const [q, setQ] = useState("")
  const [busy, setBusy] = useState(false)
  const add = async () => {
    setBusy(true)
    const { data } = await createClient().rpc("overlay_find_person", { p_query: q })
    const f = (data ?? {}) as { found?: boolean; user_id?: string; name?: string }
    if (!f.found || !f.user_id) { setBusy(false); flash.err("No MAJH account has that exact username or e-mail."); return }
    const r = await callRpc("sponsor_asset_partner_set", { p_asset: asset.id, p_user: f.user_id, p_enabled: true })
    setBusy(false)
    if (!r.ok) flash.err(r.error!); else { flash.ok(`${f.name} can now put "${asset.name}" on their streams.`); setQ(""); onDone() }
  }
  return (
    <div className="flex gap-2">
      <Input value={q} placeholder="Invite by exact username or e-mail" onChange={(e) => setQ(e.target.value)} />
      <Button type="button" variant="outline" disabled={busy || q.trim().length < 3} onClick={add}>Invite</Button>
    </div>
  )
}

export function SponsorDesk({ sponsor }: { sponsor: Sponsor }) {
  const router = useRouter()
  const flash = useFlash()
  const manage = sponsor.role === "owner" || sponsor.role === "manager"
  const [report, setReport] = useState<Report | null>(null)
  const [assets, setAssets] = useState<Asset[]>([])
  const [team, setTeam] = useState<{ user_id: string; name: string; role: string }[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [profile, setProfile] = useState({ name: sponsor.name, website_url: sponsor.website_url ?? "", logo_url: sponsor.logo_url ?? "", description: sponsor.description ?? "" })
  const [memberQ, setMemberQ] = useState(""); const [memberRole, setMemberRole] = useState("manager")

  const loadReport = async (from?: string, to?: string, includeDemo = false) => {
    const { data } = await createClient().rpc("placement_report", { p_sponsor: sponsor.id, p_owner: null, p_from: from ?? null, p_to: to ?? null, p_include_demo: includeDemo })
    setReport(data as Report)
  }
  const loadAssets = async () => { const { data } = await createClient().rpc("sponsor_assets_list", { p_sponsor: sponsor.id }); setAssets((data as Asset[]) ?? []) }
  const loadTeam = async () => { const { data } = await createClient().rpc("sponsor_team", { p_sponsor: sponsor.id }); setTeam((data as never[]) ?? []) }
  useEffect(() => { loadReport(); loadAssets(); loadTeam() }, [sponsor.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const removePartner = async (asset: string, user: string) => {
    const r = await callRpc("sponsor_asset_partner_set", { p_asset: asset, p_user: user, p_enabled: false })
    if (!r.ok) flash.err(r.error!); else loadAssets()
  }
  const retire = async (a: Asset) => {
    if (!confirm(`Retire "${a.name}"? It comes off every stream it is on.`)) return
    const r = await callRpc("sponsor_asset_save", { p_sponsor: sponsor.id, p_asset: a.id, p_patch: { status: a.status === "retired" ? "active" : "retired" } })
    if (!r.ok) flash.err(r.error!); else loadAssets()
  }
  const saveProfile = async () => {
    const r = await callRpc("sponsor_update", { p_sponsor: sponsor.id, p_patch: profile })
    if (!r.ok) flash.err(r.error!); else { flash.ok("Profile saved."); router.refresh() }
  }
  const setMember = async (user: string | null, role: string | null, query?: string) => {
    let uid = user
    if (!uid && query) {
      const { data } = await createClient().rpc("overlay_find_person", { p_query: query })
      const f = (data ?? {}) as { found?: boolean; user_id?: string }
      if (!f.found || !f.user_id) { flash.err("No MAJH account has that exact username or e-mail."); return }
      uid = f.user_id
    }
    const r = await callRpc("sponsor_member_set", { p_sponsor: sponsor.id, p_user: uid, p_role: role })
    if (!r.ok) flash.err(r.error!); else { setMemberQ(""); loadTeam() }
  }

  return (
    <div className="space-y-4">
      <Flash msg={flash.msg} />
      {sponsor.status === "suspended" && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">This sponsor account is suspended by MAJH. Nothing of it shows on streams until it is restored.</p>}
      <Tabs defaultValue="report">
        <TabsList className="flex-wrap">
          <TabsTrigger value="report">Report</TabsTrigger>
          <TabsTrigger value="assets">Assets ({assets.length})</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          {manage && <TabsTrigger value="profile">Profile</TabsTrigger>}
        </TabsList>

        <TabsContent value="report" className="pt-3">
          <ReportView report={report} title={sponsor.name} onRange={(f, t, d) => loadReport(f, t, d)} />
        </TabsContent>

        <TabsContent value="assets" className="space-y-3 pt-3">
          {manage && (adding
            ? <Card><CardHeader className="pb-3"><CardTitle className="text-base">New asset</CardTitle></CardHeader>
                <CardContent><AssetForm sponsorId={sponsor.id} flash={flash} onSaved={() => { setAdding(false); loadAssets() }} /></CardContent></Card>
            : <Button type="button" onClick={() => setAdding(true)}>Add a logo or banner</Button>)}
          {assets.length === 0 && !adding && <p className="text-sm text-muted-foreground">No assets yet. Add a logo or a banner; MAJH reviews each one before it can appear on a stream.</p>}
          {assets.map((a) => (
            <Card key={a.id} className={a.status === "retired" ? "opacity-60" : ""}>
              <CardContent className="space-y-2 pt-4 text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  {a.image_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={a.image_url} alt="" className="h-10 max-w-[100px] rounded bg-muted object-contain p-1" />}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{a.name} <span className="text-xs text-muted-foreground">· {a.kind === "logo" ? "Logo" : "Banner"}</span></p>
                    {a.headline && <p className="text-xs">{a.headline}{a.cta_label ? ` · ${a.cta_label}` : ""}</p>}
                    <p className="truncate text-xs text-muted-foreground">{a.destination_url ?? "Goes to your website"}</p>
                  </div>
                  <Badge variant={REVIEW[a.review_status]?.variant ?? "outline"}>{REVIEW[a.review_status]?.label ?? a.review_status}</Badge>
                  <Badge variant="outline">{a.availability === "open" ? "Any streamer" : "Invited only"}</Badge>
                  {a.status === "retired" ? <Badge variant="outline">Retired</Badge> : a.live_placements > 0 && <Badge>{a.live_placements} live</Badge>}
                </div>
                {a.review_status === "rejected" && a.review_note && <p className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">Why: {a.review_note}</p>}
                {a.availability === "invited" && (
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">Invited: {a.partners.length === 0 ? "nobody yet" : ""}</p>
                    <div className="flex flex-wrap gap-1">
                      {a.partners.map((p) => (
                        <Badge key={p.user_id} variant="secondary" className="gap-1">{p.name}
                          {manage && <button type="button" className="ml-1 text-xs" aria-label={`Remove ${p.name}`} onClick={() => removePartner(a.id, p.user_id)}>×</button>}</Badge>
                      ))}
                    </div>
                    {manage && <PartnerAdd asset={a} flash={flash} onDone={loadAssets} />}
                  </div>
                )}
                {manage && (
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(editing === a.id ? null : a.id)}>{editing === a.id ? "Close" : "Edit"}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => retire(a)}>{a.status === "retired" ? "Bring back" : "Retire"}</Button>
                  </div>
                )}
                {editing === a.id && <AssetForm sponsorId={sponsor.id} asset={a} flash={flash} onSaved={() => { setEditing(null); loadAssets() }} />}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="team" className="space-y-2 pt-3 text-sm">
          <p className="text-muted-foreground">Owners manage the team; managers manage assets; analysts see the report.</p>
          {team.map((m) => (
            <div key={m.user_id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <span>{m.name}</span>
              {sponsor.role === "owner" ? (
                <span className="flex items-center gap-2">
                  <select className="h-8 rounded-md border bg-background px-2" value={m.role} onChange={(e) => setMember(m.user_id, e.target.value)}>
                    <option value="owner">Owner</option><option value="manager">Manager</option><option value="analyst">Analyst</option>
                  </select>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { if (confirm(`Remove ${m.name} from ${sponsor.name}?`)) setMember(m.user_id, null) }}>Remove</Button>
                </span>
              ) : <Badge variant="outline" className="capitalize">{m.role}</Badge>}
            </div>
          ))}
          {sponsor.role === "owner" && (
            <div className="flex flex-wrap gap-2">
              <Input className="flex-1" value={memberQ} placeholder="Add by exact username or e-mail" onChange={(e) => setMemberQ(e.target.value)} />
              <select className="h-9 rounded-md border bg-background px-2" value={memberRole} onChange={(e) => setMemberRole(e.target.value)}>
                <option value="manager">Manager</option><option value="analyst">Analyst</option><option value="owner">Owner</option>
              </select>
              <Button type="button" variant="outline" disabled={memberQ.trim().length < 3} onClick={() => setMember(null, memberRole, memberQ)}>Add</Button>
            </div>
          )}
        </TabsContent>

        {manage && (
          <TabsContent value="profile" className="pt-3">
            <Card><CardHeader className="pb-3"><CardTitle className="text-base">Sponsor profile</CardTitle>
              <CardDescription>Shown to streamers choosing your assets, and the fallback for short links with no destination.</CardDescription></CardHeader>
              <CardContent className="grid gap-2 sm:grid-cols-2">
                <div><Label className="text-xs">Name</Label><Input className="mt-1" maxLength={80} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></div>
                <div><Label className="text-xs">Website (https://…)</Label><Input className="mt-1" value={profile.website_url} onChange={(e) => setProfile({ ...profile, website_url: e.target.value })} /></div>
                <div className="sm:col-span-2"><Label className="text-xs">Logo link (https://…)</Label><Input className="mt-1" value={profile.logo_url} onChange={(e) => setProfile({ ...profile, logo_url: e.target.value })} /></div>
                <div className="sm:col-span-2"><Label className="text-xs">About (up to 500 characters)</Label><Textarea className="mt-1" maxLength={500} value={profile.description} onChange={(e) => setProfile({ ...profile, description: e.target.value })} /></div>
                <Button type="button" className="sm:col-span-2" onClick={saveProfile}>Save profile</Button>
              </CardContent></Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}

/* A new sponsor account; the person becomes its owner. */
export function NewSponsorForm() {
  const router = useRouter()
  const [f, setF] = useState({ name: "", website: "", logo: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <Input maxLength={80} placeholder="Company name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Input placeholder="Website (https://…)" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
      <Input placeholder="Logo link (https://…, optional)" value={f.logo} onChange={(e) => setF({ ...f, logo: e.target.value })} />
      <Button type="button" className="sm:col-span-3" disabled={busy || f.name.trim().length < 2} onClick={async () => {
        setBusy(true); setError(null)
        const r = await callRpc("sponsor_create", { p_name: f.name, p_website_url: f.website || null, p_logo_url: f.logo || null, p_description: null })
        if (!r.ok) { setBusy(false); setError(r.error!); return }
        router.push(`/dashboard/sponsors/${r.data?.sponsor_id}`)
      }}>Create sponsor account</Button>
      {error && <p className="text-sm text-destructive sm:col-span-3">{error}</p>}
    </div>
  )
}

/* The streamer's side: how the sponsors on their own streams did (placement_report by owner). */
export function MyPlacementsReport() {
  const [report, setReport] = useState<Report | null>(null)
  const load = async (from?: string, to?: string, includeDemo = false) => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase.rpc("placement_report", { p_sponsor: null, p_owner: user.id, p_from: from ?? null, p_to: to ?? null, p_include_demo: includeDemo })
    setReport(data as Report)
  }
  useEffect(() => { load() }, [])
  return <ReportView report={report} title="sponsors-on-my-streams" onRange={(f, t, d) => load(f, t, d)} />
}

type ShareRow = { kind: string; label: string; basis: string; share: { status: "locked" | "sharing_off"; bps?: number } }

/* The streamer's own share right now (my_revenue_share, migration 209). Locked into each placement when it is made. */
export function MyRevenueShare() {
  const [rows, setRows] = useState<ShareRow[] | null>(null)
  useEffect(() => { createClient().rpc("my_revenue_share").then(({ data }) => setRows((data as ShareRow[]) ?? [])) }, [])
  if (!rows) return null
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {rows.map((r) => (
        <div key={r.kind} className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">{r.label}</p>
          <p className="text-2xl font-bold">{r.share.status === "locked" ? pct(r.share.bps) : "Off"}</p>
          <p className="text-xs text-muted-foreground">{r.share.status === "locked" ? `Your share of ${r.basis.charAt(0).toLowerCase()}${r.basis.slice(1)}.` : "MAJH has switched sharing off for this kind of revenue for now."}</p>
        </div>
      ))}
    </div>
  )
}

type Qualification = {
  ok: boolean; qualified: boolean; enforced: boolean; missing: string[]
  measures: { streams: number; obs_streams?: number; studio_streams?: number; short_streams: number; hours: number; avg_viewers: number; brand_safe_replays: number; strikes: number }
  thresholds: { window_days: number; streams: number; stream_minutes: number; hours: number; avg_viewers: number; verified_view_seconds: number; brand_safe_replays: number }
}

/* Where the streamer stands against the monthly threshold for MAJH-sold sponsorship (streamer_qualification, migration 243). */
type Bonus = { running: boolean; awarded: number; spots_left: number; mine: { amount_cents: number; credited_at: string } | null
  terms: { amount_cents: number; max_streamers: number; ends_at: string | null } | null }

export function MyQualification() {
  const [q, setQ] = useState<Qualification | null>(null)
  const [bonus, setBonus] = useState<Bonus | null>(null)
  useEffect(() => {
    const supabase = createClient()
    supabase.rpc("streamer_qualification", {}).then(({ data }) => setQ((data as Qualification) ?? null))
    supabase.rpc("founding_bonus_terms").then(({ data }) => setBonus((data as Bonus) ?? null))
  }, [])
  if (!q?.ok) return null
  const t = q.thresholds, m = q.measures
  const rows: Array<[string, number, number, string]> = [
    [`Streams of ${t.stream_minutes}+ minutes`, m.streams, t.streams, ""],
    ["Hours streamed", Number(m.hours), Number(t.hours), " h"],
    ["Average viewers watching at once", Number(m.avg_viewers), Number(t.avg_viewers), ""],
    ["Brand-safe replays", m.brand_safe_replays, t.brand_safe_replays, ""],
  ]
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Your last {t.window_days} days on MAJH</p>
        <span className={`rounded-full px-2 py-0.5 text-xs ${q.qualified ? "bg-green-500/15 text-green-600" : "bg-muted text-muted-foreground"}`}>
          {q.qualified ? "Qualified for MAJH-sold sponsors" : "Not qualified yet"}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        {rows.map(([label, have, need, unit]) => (
          <div key={label}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">{have}{unit} <span className="text-xs font-normal text-muted-foreground">of {need}{unit}</span></p>
            <div className="mt-1 h-1.5 rounded bg-muted"><div className="h-1.5 rounded bg-primary" style={{ width: `${Math.min(100, need ? (have / need) * 100 : 100)}%` }} /></div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        A viewer counts after watching {Math.round(t.verified_view_seconds / 60)} minutes on MAJH; your own viewing and other platforms' counts never do.
        Studio and OBS streams both count{m.obs_streams ? ` (${m.obs_streams} of yours came from OBS)` : ""}.
        {m.short_streams > 0 ? ` ${m.short_streams} shorter stream${m.short_streams === 1 ? "" : "s"} didn't count.` : ""}
        {m.strikes > 0 ? " An upheld report in this period pauses qualification." : ""}
        {q.enforced ? "" : " During the pilot every streamer can carry MAJH-sold sponsors; the threshold starts when the pilot ends."}
        {" "}Sponsors you bring yourself pay you 85% whether or not you qualify.
      </p>
      {bonus?.mine ? (
        <p className="text-xs text-green-600">You&apos;re a Founding Streamer: ${(bonus.mine.amount_cents / 100).toFixed(2)} went into your wallet on {new Date(bonus.mine.credited_at).toLocaleDateString()}.</p>
      ) : bonus?.running && bonus.terms && bonus.spots_left > 0 ? (
        <p className="text-xs">Founding Streamer bonus: the first {bonus.terms.max_streamers} streamers to meet this bar get ${(bonus.terms.amount_cents / 100).toFixed(2)} once, straight into their wallet. {bonus.spots_left} left{bonus.terms.ends_at ? `, until ${new Date(bonus.terms.ends_at).toLocaleDateString()}` : ""}.</p>
      ) : null}
    </div>
  )
}
