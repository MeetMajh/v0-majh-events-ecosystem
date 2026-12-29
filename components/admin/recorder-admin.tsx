"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { Copy, Loader2, Plus, Square, Video } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"

/* MAJH Recorder admin (migration 236): recorders (add, token shown once, revoke), jobs (stop), and a test page recording. */
type Worker = { id: string; name: string; created_at: string; revoked_at: string | null; last_seen_at: string | null; version: string | null
  host: Record<string, unknown>; current_job: string | null; online: boolean }
type Job = { id: string; kind: string; status: string; tournament: string | null; tournament_id: string | null; path: string | null; title: string | null
  by: string | null; attempts: number; worker: string | null; created_at: string; started_at: string | null; ended_at: string | null
  heartbeat_at: string | null; stop_requested: boolean; progress: Record<string, unknown>; error: string | null; note: string | null; media_id: string | null }
type Overview = { ok: boolean; online: boolean; switch: { running: boolean; reason?: string }; online_seconds: number; page_max_minutes: number; workers: Worker[]; jobs: Job[] }

const ago = (iso: string | null) => {
  if (!iso) return "never"
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : new Date(iso).toLocaleString()
}
const dur = (sec: unknown) => {
  const n = Math.round(Number(sec) || 0)
  return `${Math.floor(n / 3600) ? `${Math.floor(n / 3600)}:` : ""}${String(Math.floor(n / 60) % 60).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`
}
const REASONS: Record<string, string> = {
  not_platform_admin: "Only MAJH platform admins can do that.", bad_name: "Give the recorder a name (up to 60 characters).",
  bad_path: "Use a path on majhevents.com that starts with /, like /stores/majh-game-store.", bad_minutes: "Pick a length within the limit.",
  not_allowed: "You can't stop that job.", not_found: "Not found.",
}

export function RecorderAdmin({ initial }: { initial: Overview }) {
  const [d, setD] = useState<Overview>(initial)
  const [name, setName] = useState("")
  const [token, setToken] = useState<{ name: string; token: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [path, setPath] = useState("/stores/majh-game-store")
  const [minutes, setMinutes] = useState("1")
  const [title, setTitle] = useState("")

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("recorder_overview")
    if ((data as Overview | null)?.ok) setD(data as Overview)
  }, [])
  useEffect(() => { const t = setInterval(() => void load(), 5000); return () => clearInterval(t) }, [load])

  async function rpc(fn: string, args: Record<string, unknown>) {
    setBusy(fn); setNote(null)
    const { data, error } = await createClient().rpc(fn, args)
    setBusy(null)
    const r = data as { ok?: boolean; reason?: string } | null
    if (error || !r?.ok) { setNote(REASONS[r?.reason ?? ""] ?? error?.message ?? r?.reason ?? "That didn't work."); return null }
    void load()
    return data as Record<string, unknown>
  }

  const env = token ? `MAJH_URL=https://majhevents.com\nRECORDER_TOKEN=${token.token}\nRECORDER_NAME=${token.name}` : ""
  const live = d.workers.filter((w) => !w.revoked_at)

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><Video className="h-4 w-4" /> Recorders
            <Badge variant={d.online ? "default" : "secondary"}>{d.online ? "online" : "none online"}</Badge>
            {!d.switch?.running && <Badge variant="destructive">switched off ({d.switch?.reason})</Badge>}
          </CardTitle>
          <CardDescription>A recorder counts as online when it checked in within {d.online_seconds} seconds.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {live.length === 0 && <p className="text-muted-foreground">No recorders yet. Add one, then start it on any computer with Docker.</p>}
          {d.workers.map((w) => (
            <div key={w.id} className={`flex flex-wrap items-center gap-2 rounded border p-2 ${w.revoked_at ? "opacity-50" : ""}`}>
              <span className="font-medium">{w.name}</span>
              <Badge variant={w.online ? "default" : "secondary"}>{w.revoked_at ? "revoked" : w.online ? "online" : "offline"}</Badge>
              <span className="flex-1 text-xs text-muted-foreground">
                last seen {ago(w.last_seen_at)}{w.version ? ` · v${w.version}` : ""}{w.host?.os ? ` · ${String(w.host.os)}` : ""}{w.host?.cpus ? ` · ${String(w.host.cpus)} CPUs` : ""}
                {w.current_job ? " · working" : ""}
              </span>
              {!w.revoked_at && <Button size="sm" variant="ghost" disabled={!!busy}
                onClick={() => { if (window.confirm(`Revoke ${w.name}? Its token stops working; a broadcast it is running moves to another recorder.`)) void rpc("recorder_worker_revoke", { p_worker: w.id }) }}>Revoke</Button>}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Input className="h-8 w-56" placeholder="Name, e.g. Founder's Mac" value={name} onChange={(e) => setName(e.target.value)} aria-label="Recorder name" />
            <Button size="sm" disabled={!!busy || !name.trim()} onClick={async () => {
              const r = await rpc("recorder_worker_create", { p_name: name.trim() })
              if (r?.token) { setToken({ name: name.trim(), token: String(r.token) }); setName("") }
            }}>{busy === "recorder_worker_create" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}Add a recorder</Button>
          </div>
          {token && (
            <div className="space-y-2 rounded border border-amber-500 bg-amber-500/10 p-3">
              <p className="font-medium">Token for {token.name}: shown only now. Keep it out of chats, email and GitHub.</p>
              <pre className="overflow-x-auto rounded bg-background p-2 text-xs">{env}</pre>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(env).then(() => setNote("Copied."))}><Copy className="mr-1 h-4 w-4" />Copy</Button>
                <Button size="sm" variant="ghost" onClick={() => setToken(null)}>I&apos;ve saved it</Button>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-xs">
                <li>On the computer, in the repo&apos;s <code>recorder</code> folder, make a file named <code>.env</code> and paste the three lines above into it.</li>
                <li>Run <code>docker compose up -d --build</code> in that folder. The first build takes a few minutes.</li>
                <li>This page shows the recorder online within a minute. To check it, record a page below.</li>
              </ol>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Record a page</CardTitle>
          <CardDescription>Records a public MAJH page (sound included) into your media library, kept private. Up to {d.page_max_minutes} minutes. A good first test.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2 text-sm">
          <Input className="h-8 w-64" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Page path" />
          <Input className="h-8 w-20" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} aria-label="Minutes" />
          <span className="text-muted-foreground">min</span>
          <Input className="h-8 w-48" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
          <Button size="sm" disabled={!!busy} onClick={async () => {
            const r = await rpc("recorder_page_record", { p_path: path.trim(), p_minutes: Number(minutes), p_title: title || null })
            if (r) setNote(r.online ? "Queued: a recorder picks it up within a few seconds." : "Queued. No recorder is online yet; it starts as soon as one is (or is dropped after a day).")
          }}>Record</Button>
        </CardContent>
      </Card>

      {note && <p className="rounded border p-2 text-sm">{note}</p>}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Jobs</CardTitle><CardDescription>The last 40. Updates every 5 seconds.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {d.jobs.length === 0 && <p className="text-muted-foreground">No jobs yet.</p>}
          {d.jobs.map((j) => (
            <div key={j.id} className="rounded border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{j.kind === "broadcast" ? "broadcast" : "page"}</Badge>
                <span className="flex-1 font-medium">{j.kind === "broadcast" ? j.tournament ?? "Tournament" : j.title || j.path}</span>
                <Badge variant={j.status === "failed" ? "destructive" : ["running", "uploading", "stopping"].includes(j.status) ? "default" : "secondary"}>{j.status}</Badge>
                {["queued", "running"].includes(j.status) && !j.stop_requested && (
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void rpc("recorder_job_stop", { p_job: j.id })}><Square className="mr-1 h-3 w-3" />Stop</Button>
                )}
                {j.media_id && <Button asChild size="sm" variant="outline"><Link href={`/media/${j.media_id}`}>Watch</Link></Button>}
                {j.kind === "broadcast" && j.tournament_id && <Button asChild size="sm" variant="ghost"><Link href={`/dashboard/tournaments/${j.tournament_id}/production`}>Desk</Link></Button>}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {j.by ? `${j.by} · ` : ""}queued {ago(j.created_at)}{j.worker ? ` · on ${j.worker}` : ""}{j.attempts > 1 ? ` · picked up ${j.attempts} times` : ""}
                {j.progress?.seconds != null ? ` · ${dur(j.progress.seconds)} recorded` : ""}
                {typeof j.progress?.outputs === "number" ? ` · ${j.progress.outputs} destination(s)` : ""}
                {j.heartbeat_at && ["running", "stopping", "uploading"].includes(j.status) ? ` · last report ${ago(j.heartbeat_at)}` : ""}
                {j.status === "uploading" && j.progress?.uploaded_pct != null ? ` · uploading ${String(j.progress.uploaded_pct)}%` : ""}
              </p>
              {(j.error || j.note) && <p className={`mt-1 text-xs ${j.error ? "text-destructive" : "text-muted-foreground"}`}>{j.error ?? j.note}</p>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
