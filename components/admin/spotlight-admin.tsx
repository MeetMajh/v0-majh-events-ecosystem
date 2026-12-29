"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"

/* Spotlight report and switches, dated themes, and the Guardian cameos (migration 240). Every change asks why; all are logged. */
type Row = { key: string; theme: string; headline: string; enabled: boolean; live: boolean; feature_key: string | null; views: number; clicks: number; reads: number }
type Theme = { key: string; label: string; months: number[]; guardian_key: string | null }
type Sched = { id: number; starts_on: string; ends_on: string; theme_key: string; note: string | null; cancelled: boolean }
type Report = { theme_today: string; rows: Row[]; themes: Theme[]; schedule: Sched[] }
type Cameo = { id: number; path_pattern: string; guardian_key: string; pose: string; message: string; companion_key: string | null; enabled: boolean; image: string; audience: string; feature_key: string | null }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function SpotlightAdmin({ report, cameos }: { report: Report; cameos: Cameo[] }) {
  const router = useRouter()
  const [msg, setMsg] = useState<string | null>(null)
  const [s, setS] = useState({ theme: report.themes[0]?.key ?? "", from: "", to: "", why: "" })

  async function call(fn: string, args: Record<string, unknown>) {
    const why = (args.p_reason as string | undefined) ?? window.prompt("Why? (kept in the log)") ?? ""
    const { data, error } = await createClient().rpc(fn, { ...args, p_reason: why })
    const r = data as { ok: boolean; reason?: string } | null
    if (error || !r?.ok) setMsg(error?.message ?? r?.reason ?? "That didn't save.")
    else { setMsg(null); router.refresh() }
  }

  return (
    <div className="space-y-6">
      {msg && <p className="text-sm text-destructive">{msg}</p>}
      <section className="space-y-2">
        <h2 className="font-semibold">Themes by month</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          {report.themes.map((t) => (
            <Badge key={t.key} variant={t.key === report.theme_today ? "default" : "outline"}>
              {t.label}: {t.months.map((m) => MONTHS[m - 1]).join(", ") || "dated only"}{t.key === report.theme_today ? " (today)" : ""}
            </Badge>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2 rounded border p-3 text-sm">
          <span className="w-full text-xs text-muted-foreground">Put a theme on for chosen dates (overrides the month):</span>
          <select className="h-9 rounded-md border bg-background px-2" value={s.theme} onChange={(e) => setS({ ...s, theme: e.target.value })} aria-label="Theme">
            {report.themes.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <Input type="date" className="w-40" value={s.from} onChange={(e) => setS({ ...s, from: e.target.value })} aria-label="From" />
          <Input type="date" className="w-40" value={s.to} onChange={(e) => setS({ ...s, to: e.target.value })} aria-label="To" />
          <Input className="w-56" placeholder="Why (e.g. launch week)" value={s.why} onChange={(e) => setS({ ...s, why: e.target.value })} />
          <Button size="sm" onClick={() => call("spotlight_schedule_set", { p_id: null, p_starts: s.from, p_ends: s.to, p_theme: s.theme, p_cancel: null, p_reason: s.why })}>Schedule</Button>
        </div>
        {report.schedule.length > 0 && (
          <ul className="text-xs">
            {report.schedule.map((x) => (
              <li key={x.id} className={`flex items-center gap-2 ${x.cancelled ? "line-through opacity-60" : ""}`}>
                {x.starts_on} to {x.ends_on}: {report.themes.find((t) => t.key === x.theme_key)?.label} ({x.note})
                {!x.cancelled && <Button size="sm" variant="ghost" onClick={() => call("spotlight_schedule_set", { p_id: x.id, p_starts: null, p_ends: null, p_theme: null, p_cancel: true })}>Cancel</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Spotlights</h2>
        <div className="overflow-x-auto rounded border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs"><tr><th className="p-2">Spotlight</th><th className="p-2">Theme</th><th className="p-2">Views</th><th className="p-2">Clicks</th><th className="p-2">Reads</th><th className="p-2">Showing</th><th className="p-2" /></tr></thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.key} className="border-t">
                  <td className="p-2"><a href={`/spotlight/${r.key}`} className="hover:underline">{r.headline}</a></td>
                  <td className="p-2 text-xs">{report.themes.find((t) => t.key === r.theme)?.label}</td>
                  <td className="p-2">{r.views}</td><td className="p-2">{r.clicks}</td><td className="p-2">{r.reads}</td>
                  <td className="p-2 text-xs">{r.live ? "yes" : r.enabled ? `waiting for ${r.feature_key}` : "switched off"}</td>
                  <td className="p-2"><Button size="sm" variant="ghost" onClick={() => call("spotlight_set", { p_key: r.key, p_values: { enabled: !r.enabled } })}>{r.enabled ? "Switch off" : "Switch on"}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Guardian cameos</h2>
        <div className="grid gap-2 md:grid-cols-2">
          {cameos.map((c) => (
            <div key={c.id} className={`flex gap-3 rounded border p-2 text-sm ${c.enabled ? "" : "opacity-60"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.image} alt="" className="h-20 w-auto" />
              <div className="min-w-0 flex-1">
                <p className="font-mono text-xs">{c.path_pattern}</p>
                <p>{c.message}</p>
                <p className="text-xs text-muted-foreground">{c.guardian_key}{c.companion_key ? ` + ${c.companion_key}` : ""} · {c.audience}{c.feature_key ? ` · while ${c.feature_key} runs` : ""}</p>
                <div className="mt-1 flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => call("guardian_cameo_set", { p_id: c.id, p_values: { enabled: !c.enabled } })}>{c.enabled ? "Switch off" : "Switch on"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => { const m = window.prompt("New words (shows it again to everyone)", c.message); if (m) void call("guardian_cameo_set", { p_id: c.id, p_values: { message: m } }) }}>Change words</Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
