"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Film, Loader2, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"

/*
  Every Go live of a tournament and its replay (migration 169). Staff can ask Mux for a replay the webhook
  missed; the public sees only finished replays.
*/

type Broadcast = {
  id: string; started_at: string; ended_at: string | null; outputs: number
  recording_status: string; vod_playback_id: string | null; duration_seconds: number | null; note: string | null; media_id: string | null
}

const fmt = (s: number | null) => (s == null ? "" : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`)

export function PastBroadcasts({ tournamentId, staff = false }: { tournamentId: string; staff?: boolean }) {
  const [rows, setRows] = useState<Broadcast[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const { data } = await createClient().from("tournament_broadcasts")
      .select("id, started_at, ended_at, outputs, recording_status, vod_playback_id, duration_seconds, note, media_id")
      .eq("tournament_id", tournamentId).order("started_at", { ascending: false })
    setRows((data as Broadcast[] | null) ?? [])
  }, [tournamentId])

  useEffect(() => {
    load()
    const supabase = createClient()
    const ch = supabase.channel(`broadcasts-${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_broadcasts", filter: `tournament_id=eq.${tournamentId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tournamentId, load])

  async function find(id: string) {
    setBusy(id)
    const r = await fetch("/api/production/recording", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ broadcastId: id }) })
      .then((x) => x.json()).catch(() => ({ reason: "Network error" }))
    setBusy(null)
    setMsg((m) => ({ ...m, [id]: r.status === "ready" ? "Replay ready and in the media library." : r.reason ?? r.status }))
    load()
  }

  const shown = staff ? rows : rows.filter((r) => r.recording_status === "ready" && r.vod_playback_id)
  if (!shown.length) {
    return staff ? <p className="text-sm text-muted-foreground">No broadcasts yet. Each time you go live, it's listed here with its replay.</p> : null
  }

  return (
    <div className="space-y-2">
      {!staff && <p className="flex items-center gap-2 text-sm font-semibold"><Film className="h-4 w-4" /> Replays</p>}
      {shown.map((b) => (
        <div key={b.id} className="rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {new Date(b.started_at).toLocaleString()}
              {b.duration_seconds != null && <span className="text-muted-foreground"> · {fmt(b.duration_seconds)}</span>}
              {staff && <span className="text-muted-foreground"> · {b.outputs} output(s)</span>}
            </span>
            <span className="flex items-center gap-2">
              {staff && <Badge variant={b.recording_status === "ready" ? "default" : b.recording_status === "failed" ? "destructive" : "secondary"}>{b.recording_status}</Badge>}
              {b.media_id && (
                <Button asChild size="sm" variant="ghost"><Link href={`/media/${b.media_id}`}>In media library</Link></Button>
              )}
              {staff && b.vod_playback_id && !b.media_id && (
                <Button size="sm" variant="ghost" onClick={() => find(b.id)} disabled={busy === b.id}>
                  {busy === b.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Publish to media library
                </Button>
              )}
              {b.vod_playback_id ? (
                <Button size="sm" variant="outline" onClick={() => setOpen(open === b.id ? null : b.id)}>{open === b.id ? "Close" : "Watch replay"}</Button>
              ) : staff && b.ended_at && b.recording_status !== "failed" ? (
                <Button size="sm" variant="outline" onClick={() => find(b.id)} disabled={busy === b.id}>
                  {busy === b.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}Find recording
                </Button>
              ) : null}
            </span>
          </div>
          {staff && (msg[b.id] || b.note) && <p className="mt-1 text-xs text-muted-foreground">{msg[b.id] ?? b.note}</p>}
          {open === b.id && b.vod_playback_id && (
            <iframe src={`https://player.mux.com/${b.vod_playback_id}`} title="Broadcast replay"
              className="mt-2 aspect-video w-full rounded-lg border" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
          )}
        </div>
      ))}
    </div>
  )
}
