import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Live and recording usage | MAJH" }

/* /dashboard/admin/media-usage: LiveKit connection and recording minutes against the free limits (media_usage_report, migration 230). */
type Month = { month: string; connection_minutes: number; egress_minutes: number; by_kind: Record<string, number> }
type Report = { ok: boolean; limits: { connection_minutes: number; egress_minutes: number; warn_pct: number }; months: Month[]; live_now: number; last_event_at: string | null }
const KINDS: Record<string, string> = { match_rooms: "Match and friends rooms", studio: "Studio", phone_camera: "Phone as camera", other: "Other" }

function Meter({ label, used, cap, warn }: { label: string; used: number; cap: number; warn: number }) {
  const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0
  const tone = used >= cap ? "bg-destructive" : pct >= warn ? "bg-amber-500" : "bg-primary"
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm"><span>{label}</span><span className="tabular-nums">{used.toLocaleString()} of {cap.toLocaleString()} min ({pct}%)</span></div>
      <div className="h-2 overflow-hidden rounded bg-muted"><div className={`h-full ${tone}`} style={{ width: `${pct}%` }} /></div>
    </div>
  )
}

export default async function MediaUsagePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/media-usage")
  const { data } = await supabase.rpc("media_usage_report")
  const r = data as Report | null
  if (!r?.ok) return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="Usage of the live video service is visible to MAJH platform admins." backHref="/dashboard" /></div>
  const [now, ...past] = r.months
  const fmt = (m: string) => new Date(`${m}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Live and recording usage</h1>
        <p className="text-sm text-muted-foreground">Minutes on LiveKit, the live video service, against its free monthly limits (reset on the 1st, UTC). When connection minutes stay near the limit, it&apos;s time to run LiveKit ourselves.</p>
      </div>
      {!r.last_event_at && (
        <p className="rounded border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          No usage has arrived from LiveKit yet. In LiveKit Cloud, open Settings, then Webhooks, add https://majhevents.com/api/livekit/webhook and choose MAJH&apos;s API key. Usage counts from then on.
        </p>
      )}
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">{fmt(now.month)} {r.live_now > 0 && <Badge className="ml-1">{r.live_now} connected now</Badge>}</CardTitle>
          <CardDescription>Warning at {r.limits.warn_pct}%. Platform admins get a notification once a month at the warning and at the limit.{r.last_event_at ? ` Last update from LiveKit: ${new Date(r.last_event_at).toLocaleString()}.` : ""}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <Meter label="Connection minutes (everyone in a live room)" used={now.connection_minutes} cap={r.limits.connection_minutes} warn={r.limits.warn_pct} />
          <Meter label="Recording minutes (LiveKit's recorder)" used={now.egress_minutes} cap={r.limits.egress_minutes} warn={r.limits.warn_pct} />
          {Object.keys(now.by_kind).length > 0 && (
            <div className="text-sm">
              <p className="mb-1 font-medium">Where connection minutes went</p>
              {Object.entries(now.by_kind).sort((a, b) => b[1] - a[1]).map(([k, m]) => (
                <div key={k} className="flex justify-between border-b py-1 last:border-0"><span>{KINDS[k] ?? k}</span><span className="tabular-nums">{m.toLocaleString()} min</span></div>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Recordings made in the browser (Studio device recording, &quot;Record this match&quot;) use no LiveKit recording minutes.</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Earlier months</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {past.map((m) => (
            <div key={m.month} className="flex justify-between border-b py-1 last:border-0"><span>{fmt(m.month)}</span><span className="tabular-nums">{m.connection_minutes.toLocaleString()} connection · {m.egress_minutes.toLocaleString()} recording min</span></div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
