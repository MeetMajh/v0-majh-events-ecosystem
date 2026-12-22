"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ArrowLeft, Camera, CheckCircle2, CloudOff, RefreshCw, XCircle } from "lucide-react"

/*
  The gate (migration 193; the Stag's first skill). Every scan goes through public.event_scan, which decides from the pass rules
  (day, zone, re-entry, waiver, minimum age) and records it. Works without Wi-Fi: "Get ready for offline" saves the event's gate
  list (hashed codes, never the codes) on this device; offline scans are checked against it and queued, then sent in order with
  event_scan_batch when the connection is back. Each queued scan carries its own reference, so sending twice records once.
  Input: a USB/Bluetooth scanner (it types the code), the camera (where the browser can read QR codes), or the ticket number.
*/

type Zone = { key: string; label: string }
type Event = { id: string; name: string; starts_at: string; status: string; zones?: Zone[] | null }
type Stats = { checked_in: number; valid_tickets: number; check_in_rate: number; inside_now?: number; refused?: Record<string, number> } | null
type Result = { ok: boolean; result: string; message?: string; name?: string; pass?: string; ticket_number?: string; id_check?: boolean; offline?: boolean; at: string }
type ManifestTicket = { h: string; n: string; name: string; pass: string; zones: string[]; dates: string[] | null; reentry: boolean; min_age: number | null; status: string; waiver_ok: boolean; inside: boolean | null }
type Manifest = { generated_at: string; event: { timezone: string }; tickets: ManifestTicket[] }
type Queued = { code: string; gate: string; zone: string; action: "in" | "out"; device: string; client_ref: string; scanned_at: string }

const deviceId = () => {
  try {
    let d = localStorage.getItem("majh:gate:device")
    if (!d) { d = `gate-${crypto.randomUUID().slice(0, 8)}`; localStorage.setItem("majh:gate:device", d) }
    return d
  } catch { return "gate-unknown" }
}
async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

export function CheckInScanner({ event, stats: initialStats }: { event: Event; stats: Stats; userId?: string }) {
  const zones: Zone[] = event.zones?.length ? event.zones : [{ key: "general", label: "General admission" }]
  const [stats, setStats] = useState<Stats>(initialStats)
  const [code, setCode] = useState("")
  const [gate, setGate] = useState("Main entrance")
  const [zone, setZone] = useState(zones[0].key)
  const [action, setAction] = useState<"in" | "out">("in")
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Result[]>([])
  const [online, setOnline] = useState(true)
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [queue, setQueue] = useState<Queued[]>([])
  const [camera, setCamera] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const key = `majh:gate:${event.id}`

  useEffect(() => {
    try {
      const m = localStorage.getItem(`${key}:manifest`); if (m) setManifest(JSON.parse(m))
      const q = localStorage.getItem(`${key}:queue`); if (q) setQueue(JSON.parse(q))
      const g = localStorage.getItem("majh:gate:name"); if (g) setGate(g)
    } catch { /* nothing saved */ }
    setOnline(navigator.onLine)
    const up = () => setOnline(true), down = () => setOnline(false)
    window.addEventListener("online", up); window.addEventListener("offline", down)
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down) }
  }, [key])
  useEffect(() => { try { localStorage.setItem(`${key}:queue`, JSON.stringify(queue)) } catch { /* full */ } }, [queue, key])
  useEffect(() => { try { localStorage.setItem("majh:gate:name", gate) } catch { /* ok */ } }, [gate])

  const refreshStats = useCallback(async () => {
    const { data } = await createClient().rpc("event_stats", { p_event: event.id })
    if ((data as { ok?: boolean } | null)?.ok) setStats(data as Stats)
  }, [event.id])

  const prepareOffline = useCallback(async () => {
    const { data, error } = await createClient().rpc("event_gate_manifest", { p_event: event.id })
    const m = data as (Manifest & { ok: boolean; reason?: string }) | null
    if (error || !m?.ok) { setNote(error?.message ?? "Couldn't download the gate list."); return }
    setManifest(m)
    try { localStorage.setItem(`${key}:manifest`, JSON.stringify(m)); setNote(`Ready for offline: ${m.tickets.length} tickets saved on this device.`) }
    catch { setNote("This device doesn't have room to save the gate list.") }
  }, [event.id, key])

  const sync = useCallback(async () => {
    if (!queue.length) return
    const { data, error } = await createClient().rpc("event_scan_batch", { p_event: event.id, p_scans: queue })
    const r = data as { ok: boolean; results?: Array<{ client_ref: string; result: string }> } | null
    if (error || !r?.ok) { setNote(error?.message ?? "Couldn't send the offline scans yet."); return }
    const conflicts = (r.results ?? []).filter((x) => x.result !== "ok")
    setQueue([])
    setNote(`Sent ${r.results?.length ?? 0} offline scans.${conflicts.length ? ` ${conflicts.length} didn't stand (for example, already inside from another gate): ${conflicts.map((c) => c.result).join(", ")}.` : ""}`)
    void refreshStats()
    void prepareOffline()
  }, [queue, event.id, refreshStats, prepareOffline])
  useEffect(() => { if (online && queue.length) void sync() }, [online]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => { if (navigator.onLine) void refreshStats() }, 15000); return () => clearInterval(t) }, [refreshStats])

  async function offlineCheck(raw: string, client_ref: string): Promise<Result> {
    const at = new Date().toISOString()
    if (!manifest) return { ok: false, result: "no_offline_list", message: "Offline and no gate list on this device. Get ready for offline while connected.", at, offline: true }
    const h = await sha256(raw)
    const t = manifest.tickets.find((x) => x.h === h || x.n === raw.toUpperCase())
    const q: Queued = { code: raw, gate, zone, action, device: deviceId(), client_ref, scanned_at: at }
    if (!t) return { ok: false, result: "unknown", message: "Not on the gate list.", at, offline: true }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: manifest.event.timezone || "UTC" }).format(new Date())
    const why =
      ["cancelled", "refunded", "transferred", "expired"].includes(t.status) ? "void"
      : t.dates && !t.dates.includes(today) ? "wrong_day"
      : action === "in" && !(t.zones.includes(zone) || t.zones.includes("all")) ? "no_access"
      : action === "in" && !t.waiver_ok ? "waiver_needed"
      : action === "in" && t.inside ? "already_in"
      : action === "out" && !t.inside ? "not_in"
      : "ok"
    setQueue((qs) => [...qs, q])
    if (why === "ok") {
      t.inside = action === "in"
      setManifest({ ...manifest })
      try { localStorage.setItem(`${key}:manifest`, JSON.stringify(manifest)) } catch { /* ok */ }
    }
    const msg: Record<string, string> = { ok: action === "in" ? (t.min_age ? `Let in after an ID check (minimum age ${t.min_age}).` : "Let in.") : "Checked out.",
      void: `This ticket was ${t.status}.`, wrong_day: "This pass isn't valid today.", no_access: "This pass doesn't open this zone.",
      waiver_needed: "The waiver isn't signed.", already_in: "Already inside.", not_in: "This ticket isn't checked in." }
    return { ok: why === "ok", result: why, message: `${msg[why]} (offline: confirmed when the connection is back)`, name: t.name, pass: t.pass, ticket_number: t.n, id_check: !!t.min_age, offline: true, at }
  }

  async function scan(raw: string) {
    const c = raw.trim()
    if (!c || busy) return
    setBusy(true)
    const client_ref = `${deviceId()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    let r: Result
    try {
      if (!navigator.onLine) throw new Error("offline")
      const { data, error } = await createClient().rpc("event_scan", {
        p_event: event.id, p_code: c, p_gate: gate, p_zone: zone, p_action: action, p_device: deviceId(), p_client_ref: client_ref, p_scanned_at: new Date().toISOString(),
      })
      if (error) throw new Error(error.message)
      r = { ...(data as Omit<Result, "at">), at: new Date().toISOString() }
      void refreshStats()
    } catch {
      setOnline(false)
      r = await offlineCheck(c, client_ref)
    }
    setResults((rs) => [r, ...rs].slice(0, 15))
    setBusy(false)
    setCode("")
    inputRef.current?.focus()
  }

  // camera: the browser's own QR reader where it has one (Chrome on Android, desktop Chrome/Edge)
  useEffect(() => {
    if (!camera) return
    type Detector = { detect: (v: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> }
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
    if (!BD) { setNote("This browser can't read QR codes from the camera. Use a handheld scanner or type the ticket number."); setCamera(false); return }
    let stream: MediaStream | null = null, stop = false, last = ""
    const detector = new BD({ formats: ["qr_code", "code_128"] })
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then((s) => {
      stream = s
      if (videoRef.current) { videoRef.current.srcObject = s; void videoRef.current.play() }
      const tick = async () => {
        if (stop || !videoRef.current) return
        try {
          const found = await detector.detect(videoRef.current)
          const v = found[0]?.rawValue
          if (v && v !== last) { last = v; await scan(v); setTimeout(() => { last = "" }, 2500) }
        } catch { /* frame not ready */ }
        setTimeout(tick, 300)
      }
      void tick()
    }).catch(() => { setNote("Camera permission was refused."); setCamera(false) })
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [camera]) // eslint-disable-line react-hooks/exhaustive-deps

  const last = results[0]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Button variant="ghost" size="sm" asChild className="-ml-2"><Link href={`/dashboard/ticketing/${event.id}`}><ArrowLeft className="mr-2 h-4 w-4" />Back to event</Link></Button>
          <h1 className="text-2xl font-bold">{event.name}</h1>
          <p className="text-sm text-muted-foreground">Gate: scan tickets in and out</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {online ? <Badge variant="secondary">Online</Badge> : <Badge variant="destructive"><CloudOff className="mr-1 h-3 w-3" />Offline</Badge>}
          {queue.length > 0 && <Button size="sm" variant="outline" onClick={sync}><RefreshCw className="mr-1 h-3 w-3" />Send {queue.length} offline scans</Button>}
          <Button size="sm" variant="outline" onClick={prepareOffline}>{manifest ? "Refresh offline list" : "Get ready for offline"}</Button>
          <Button size="sm" variant="outline" asChild><Link href={`/dashboard/ticketing/${event.id}/access`}>Passes and staff</Link></Button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold">{stats?.checked_in ?? 0}</div><div className="text-xs text-muted-foreground">Checked in</div></CardContent></Card>
        <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold">{stats?.inside_now ?? "–"}</div><div className="text-xs text-muted-foreground">Inside now</div></CardContent></Card>
        <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold">{stats?.valid_tickets ?? 0}</div><div className="text-xs text-muted-foreground">Valid tickets</div></CardContent></Card>
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs">Gate name<Input value={gate} onChange={(e) => setGate(e.target.value)} /></label>
            <label className="text-xs">Zone
              <select className="mt-1 w-full rounded-md border bg-background px-2 py-2 text-sm" value={zone} onChange={(e) => setZone(e.target.value)}>
                {zones.map((z) => <option key={z.key} value={z.key}>{z.label}</option>)}
              </select>
            </label>
            <div className="text-xs">Direction
              <div className="mt-1 flex gap-2">
                <Button type="button" size="sm" variant={action === "in" ? "default" : "outline"} onClick={() => setAction("in")}>In</Button>
                <Button type="button" size="sm" variant={action === "out" ? "default" : "outline"} onClick={() => setAction("out")}>Out</Button>
              </div>
            </div>
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void scan(code) }}>
            <Input ref={inputRef} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan a ticket, or type its number" aria-label="Ticket code or number" />
            <Button type="submit" disabled={busy || !code.trim()}>Check</Button>
            <Button type="button" variant="outline" onClick={() => setCamera(!camera)} aria-label="Camera"><Camera className="h-4 w-4" /></Button>
          </form>
          {camera && <video ref={videoRef} className="w-full rounded-md bg-black" muted playsInline />}
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </CardContent>
      </Card>

      {last && (
        <Card className={last.ok ? (last.id_check ? "border-amber-500" : "border-emerald-500") : "border-destructive"}>
          <CardContent className="flex items-start gap-3 p-4">
            {last.ok ? <CheckCircle2 className="h-10 w-10 shrink-0 text-emerald-500" /> : <XCircle className="h-10 w-10 shrink-0 text-destructive" />}
            <div>
              <p className="text-lg font-semibold">{last.message ?? last.result}</p>
              <p className="text-sm text-muted-foreground">{[last.name, last.pass, last.ticket_number].filter(Boolean).join(" · ")}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {results.length > 1 && (
        <div className="space-y-1 text-sm">
          {results.slice(1).map((r, i) => (
            <p key={i} className="flex justify-between border-t pt-1"><span>{r.ok ? "✓" : "✗"} {r.name || r.ticket_number || r.result} {r.offline ? "(offline)" : ""}</span><span className="text-xs text-muted-foreground">{new Date(r.at).toLocaleTimeString()}</span></p>
          ))}
        </div>
      )}
    </div>
  )
}
