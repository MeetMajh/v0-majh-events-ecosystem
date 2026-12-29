"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, Plus, Radio, Square, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { MatchVideo } from "@/components/play/match-video"
import { RoomsBroadcastCard } from "@/components/tournaments/rooms-broadcast-card"
import { useBroadcastState } from "@/components/overlay/broadcast-state-layer"
import { PastBroadcasts } from "@/components/tournaments/past-broadcasts"

/*
  The production desk (migrations 155, 158, 165-168). Pick the feature table and its backup, watch both
  match rooms live (staff join hidden), add where the broadcast goes (YouTube/Twitch/Kick/Facebook/custom
  RTMP; keys are stored server-side and never shown again), and go live: the platform films the program
  page and streams it to the site (Mux) and every destination at once.
*/

type Production = { status: string; mux_playback_id: string | null; outputs: number; note: string | null; started_at: string | null; route?: string }
type Dest = { id: string; platform: string; label: string | null; rtmp_url: string; has_key: boolean; enabled: boolean }
type Match = { id: string; table_number: number | null; is_bye: boolean; player1: { display_name: string } | null; player2: { display_name: string } | null }

const DEFAULT_URL: Record<string, string> = {
  youtube: "rtmp://a.rtmp.youtube.com/live2",
  twitch: "rtmp://live.twitch.tv/app",
  kick: "rtmps://fa723fc1b171.global-contribute.live-video.net/app",
  facebook: "rtmps://live-api-s.facebook.com:443/rtmp",
  custom: "rtmp://",
}

export function ProductionDesk({ tournamentId, tournamentSlug, roundId, matches }: {
  tournamentId: string; tournamentSlug: string; roundId: string | null; matches: Match[]
}) {
  const supabase = createClient()
  const { toast } = useToast()
  const state = useBroadcastState(tournamentId)
  const [prod, setProd] = useState<Production | null>(null)
  const [dests, setDests] = useState<Dest[]>([])
  const [rooms, setRooms] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  // MAJH Recorder (migration 236): while one is online, Go live goes through it; otherwise LiveKit egress
  const [recorderOnline, setRecorderOnline] = useState<boolean | null>(null)
  const [nd, setNd] = useState({ platform: "youtube", rtmp_url: DEFAULT_URL.youtube, stream_key: "", label: "" })

  const load = useCallback(async () => {
    const [{ data: p }, { data: d }] = await Promise.all([
      supabase.from("tournament_productions").select("status, mux_playback_id, outputs, note, started_at, route").eq("tournament_id", tournamentId).maybeSingle(),
      supabase.rpc("tournament_destinations", { p_tournament: tournamentId }),
    ])
    void supabase.rpc("recorder_online").then(({ data }) => setRecorderOnline(data === true))
    setProd((p as Production | null) ?? { status: "idle", mux_playback_id: null, outputs: 0, note: null, started_at: null })
    setDests((d as Dest[] | null) ?? [])
  }, [supabase, tournamentId])

  useEffect(() => {
    load()
    const ch = supabase.channel(`production-${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_productions", filter: `tournament_id=eq.${tournamentId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [supabase, tournamentId, load])

  // the match rooms of the feature and backup tables
  useEffect(() => {
    const ids = [state?.feature_match_id, state?.backup_match_id].filter(Boolean) as string[]
    if (!ids.length) { setRooms({}); return }
    supabase.from("match_rooms").select("id, tournament_match_id").in("tournament_match_id", ids)
      .then(({ data }) => setRooms(Object.fromEntries((data ?? []).map((r) => [r.tournament_match_id, r.id]))))
  }, [supabase, state?.feature_match_id, state?.backup_match_id])

  async function golive(action: "start" | "stop") {
    if (action === "stop" && !window.confirm("End the broadcast for every viewer and destination?")) return
    setBusy(action)
    const res = await fetch("/api/production", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tournamentId, action }) })
    const r = await res.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) toast({ title: action === "start" ? "Couldn't go live" : "Couldn't stop", description: r.reason, variant: "destructive" })
    else toast({ title: action === "start" ? (r.route === "recorder" ? `Starting through MAJH Recorder (${r.outputs} destination(s))` : `On air to ${r.outputs} output(s)`)
      : r.route === "recorder" ? "Ending: MAJH Recorder is saving the replay" : "Broadcast ended" })
    load()
  }

  async function addDest() {
    if (!nd.stream_key.trim()) { toast({ title: "Paste the stream key from the platform", variant: "destructive" }); return }
    setBusy("dest")
    const { error } = await supabase.from("tournament_stream_destinations").insert({
      tournament_id: tournamentId, platform: nd.platform, rtmp_url: nd.rtmp_url.trim(), stream_key: nd.stream_key.trim(), label: nd.label || null,
    })
    setBusy(null)
    if (error) { toast({ title: "Not saved", description: error.message, variant: "destructive" }); return }
    setNd({ platform: "youtube", rtmp_url: DEFAULT_URL.youtube, stream_key: "", label: "" })
    toast({ title: "Destination added", description: "Its key is stored on the server and won't be shown again." }); load()
  }

  const live = prod?.status === "live"
  const label = (id?: string | null) => {
    const m = matches.find((x) => x.id === id)
    return m ? `${m.table_number ? `Table ${m.table_number}: ` : ""}${m.player1?.display_name ?? "?"} vs ${m.player2?.display_name ?? "?"}` : "No match picked"
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Radio className={live ? "h-5 w-5 animate-pulse text-red-500" : "h-5 w-5"} /> Broadcast
              <Badge variant={live ? "destructive" : "secondary"}>{prod?.status ?? "…"}</Badge>
            </CardTitle>
            <CardDescription>
              {live ? `On air to ${prod?.outputs} output(s) since ${prod?.started_at ? new Date(prod.started_at).toLocaleTimeString() : "now"}${prod?.route === "recorder" ? ", through MAJH Recorder" : ""}.`
                : prod?.status === "starting" ? (prod.note ?? "Starting...")
                : prod?.status === "stopping" ? "Ending: the replay is being saved." : "Off air."}
              {prod?.status === "failed" && prod.note ? ` Last attempt failed: ${prod.note}` : ""}
              {!live && prod?.status !== "starting" && recorderOnline !== null && (
                <span className="block text-xs">{recorderOnline
                  ? "MAJH Recorder is online: Go live sends the broadcast through it (no LiveKit recording minutes) and keeps the replay in MAJH's storage."
                  : "No MAJH Recorder is online: Go live uses LiveKit's recorder (60 free minutes a month), with the replay on Mux."}</span>
              )}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {live || (prod?.route === "recorder" && prod?.status === "starting") ? (
              <Button variant="destructive" onClick={() => golive("stop")} disabled={!!busy}>
                {busy === "stop" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Square className="mr-2 h-4 w-4" />}End broadcast
              </Button>
            ) : (
              <Button onClick={() => golive("start")} disabled={!!busy || prod?.status === "starting"}>
                {busy === "start" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Radio className="mr-2 h-4 w-4" />}Go live
              </Button>
            )}
            <Button asChild variant="outline"><Link href={`/esports/tournaments/${tournamentSlug}/live`} target="_blank">Watch page</Link></Button>
          </div>
        </CardHeader>
        {live && prod?.mux_playback_id && (
          <CardContent>
            <iframe src={`https://player.mux.com/${prod.mux_playback_id}?muted=true&autoplay=true`} title="Program (what viewers see)"
              className="aspect-video w-full max-w-3xl rounded-lg border" allow="autoplay; fullscreen" />
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Past broadcasts</CardTitle>
          <CardDescription>Every time you went live, with its replay (ready a few minutes after you end).</CardDescription></CardHeader>
        <CardContent><PastBroadcasts tournamentId={tournamentId} staff /></CardContent>
      </Card>

      <RoomsBroadcastCard tournamentId={tournamentId} tournamentSlug={tournamentSlug} roundId={roundId} matches={matches} />

      <div className="grid gap-4 lg:grid-cols-2">
        {([["Feature table (on air)", state?.feature_match_id], ["Backup table (standby)", state?.backup_match_id]] as const).map(([title, mid]) => (
          <Card key={title}>
            <CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle><CardDescription>{label(mid)}</CardDescription></CardHeader>
            <CardContent>
              {mid && rooms[mid] ? <MatchVideo roomId={rooms[mid]} watchOnly /> : (
                <p className="text-sm text-muted-foreground">
                  {mid ? "This match has no room yet: turn match rooms on and start the round (or open rooms now)." : "Pick a match above."}
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Where the broadcast goes</CardTitle>
          <CardDescription>The site always gets it (Mux, recorded). Add YouTube, Twitch, Kick, Facebook or any RTMP server; all go out at once.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {dests.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
              <span><Badge variant="outline" className="mr-2 capitalize">{d.platform}</Badge>{d.label || d.rtmp_url}{!d.has_key && <span className="ml-2 text-amber-600">no key</span>}</span>
              <span className="flex items-center gap-2">
                <Switch checked={d.enabled} onCheckedChange={async (v) => { await supabase.from("tournament_stream_destinations").update({ enabled: v }).eq("id", d.id); load() }} />
                <Button size="icon" variant="ghost" aria-label="Remove destination"
                  onClick={async () => { if (!window.confirm("Remove this destination?")) return; await supabase.from("tournament_stream_destinations").delete().eq("id", d.id); load() }}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </span>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Select value={nd.platform} onValueChange={(v) => setNd({ ...nd, platform: v, rtmp_url: DEFAULT_URL[v] })}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.keys(DEFAULT_URL).map((k) => <SelectItem key={k} value={k} className="capitalize">{k}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="w-72" value={nd.rtmp_url} onChange={(e) => setNd({ ...nd, rtmp_url: e.target.value })} aria-label="Server (RTMP URL)" />
            <Input className="w-56" type="password" placeholder="Stream key" value={nd.stream_key} onChange={(e) => setNd({ ...nd, stream_key: e.target.value })} />
            <Input className="w-40" placeholder="Label (optional)" value={nd.label} onChange={(e) => setNd({ ...nd, label: e.target.value })} />
            <Button size="sm" onClick={addDest} disabled={busy === "dest"}><Plus className="mr-1 h-4 w-4" />Add</Button>
          </div>
          <p className="text-xs text-muted-foreground">Changes to destinations apply the next time you go live.</p>
        </CardContent>
      </Card>
    </div>
  )
}
