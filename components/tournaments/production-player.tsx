"use client"

import { useEffect, useState } from "react"
import { Radio } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { PastBroadcasts } from "@/components/tournaments/past-broadcasts"
import MuxPlayer from "@mux/mux-player-react"

/* The tournament's own broadcast (migration 166): shown while the production desk is on air, hidden otherwise. */
export function ProductionPlayer({ tournamentId }: { tournamentId: string }) {
  const [playback, setPlayback] = useState<string | null>(null)
  // MAJH Recorder broadcasts (migration 236) play as MAJH's own live video, served from storage through /api/live/recorder
  const [recorderJob, setRecorderJob] = useState<string | null>(null)
  useEffect(() => {
    const supabase = createClient()
    const load = () =>
      supabase.from("tournament_productions").select("status, mux_playback_id, route, recorder_job_id").eq("tournament_id", tournamentId).maybeSingle()
        .then(({ data }) => {
          const live = data?.status === "live"
          setPlayback(live && data?.route !== "recorder" ? data.mux_playback_id : null)
          setRecorderJob(live && data?.route === "recorder" ? data.recorder_job_id : null)
        })
    load()
    const ch = supabase.channel(`prod-watch-${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_productions", filter: `tournament_id=eq.${tournamentId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tournamentId])
  if (recorderJob) {
    return (
      <div className="mb-6">
        <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-500"><Radio className="h-4 w-4 animate-pulse" /> Live broadcast</p>
        <MuxPlayer src={`/api/live/recorder/${recorderJob}/index.m3u8`} streamType="live" autoPlay="muted" muted
          className="aspect-video w-full overflow-hidden rounded-xl border" />
      </div>
    )
  }
  if (!playback) return <div className="mb-6"><PastBroadcasts tournamentId={tournamentId} /></div>
  return (
    <div className="mb-6">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-500"><Radio className="h-4 w-4 animate-pulse" /> Live broadcast</p>
      <iframe src={`https://player.mux.com/${playback}?autoplay=true&muted=true`} title="Live broadcast"
        className="aspect-video w-full rounded-xl border" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
    </div>
  )
}
