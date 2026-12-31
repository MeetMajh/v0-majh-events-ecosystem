"use client"

import { Suspense, useEffect, useState } from "react"
import { useParams, useSearchParams } from "next/navigation"
import { Track } from "livekit-client"
import { LiveKitRoom, RoomAudioRenderer, VideoTrack, useTracks, type TrackReferenceOrPlaceholder } from "@livekit/components-react"
import { BroadcastStateLayer, useBroadcastState } from "@/components/overlay/broadcast-state-layer"
import { ProgramSponsors } from "@/components/overlay/interactive"

/*
  The broadcast program (migrations 166-168). LiveKit web egress opens this page and streams it to Mux and
  every destination. It shows the feature table's match room: both players' game screens side by side, their
  cameras in the corners, the live scoreboard (/overlay/match/<id>) on top, and the broadcast desk's slate.
  When the desk switches the feature table (or uses the backup), this page joins the new room by itself.
  It signs in with the production key in its address; the key only lets it watch.
*/

type Pass = { ok: boolean; room?: string | null; token?: string; url?: string; featureMatchId?: string | null; seats?: (string | null)[]; reason?: string }

function Program() {
  const { id } = useParams<{ id: string }>()
  const key = useSearchParams().get("key") ?? ""
  const state = useBroadcastState(id)
  const [pass, setPass] = useState<Pass | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/production/program-token?t=${id}&key=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then((r) => r.json()).then((p: Pass) => { if (live) setPass(p) }).catch(() => {})
    return () => { live = false }
  }, [id, key, state?.feature_match_id])

  const slug = state?.tournament_slug
  const scene = state?.scene === "standings" || state?.scene === "bracket" ? state.scene : "match"
  if (slug && scene !== "match") {
    return (
      <div style={{ width: 1920, height: 1080, background: "#05060a", position: "relative", overflow: "hidden" }}>
        <iframe key={scene} src={`/overlay/tournament/${slug}/${scene}`} title={scene}
          style={{ position: "absolute", inset: 0, width: 1920, height: 1080, border: 0 }} />
      </div>
    )
  }
  return (
    <div style={{ width: 1920, height: 1080, background: "#05060a", position: "relative", overflow: "hidden", color: "white" }}>
      <BroadcastStateLayer tournament={id} />
      {state?.tournament_id && <ProgramSponsors tournamentId={state.tournament_id} />}
      {pass?.ok && pass.room && pass.token && pass.url ? (
        <LiveKitRoom key={pass.room} token={pass.token} serverUrl={pass.url} connect audio={false} video={false} style={{ width: "100%", height: "100%" }}>
          <ProgramStage seats={pass.seats ?? []} />
          <RoomAudioRenderer />
        </LiveKitRoom>
      ) : (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column" }}>
          <p style={{ fontSize: 64, fontWeight: 900 }}>{state?.tournament_name ?? "MAJH Events"}</p>
          <p style={{ fontSize: 32, opacity: 0.7, marginTop: 12 }}>
            {pass && !pass.ok ? "Broadcast pass refused" : "The feature match starts soon"}
          </p>
        </div>
      )}
      {pass?.featureMatchId && (
        <iframe
          key={pass.featureMatchId}
          src={`/overlay/match/${pass.featureMatchId}`}
          title="Scoreboard"
          style={{ position: "absolute", top: 0, left: 0, width: 1920, height: 220, border: 0, background: "transparent", pointerEvents: "none" }}
        />
      )}
    </div>
  )
}

function Fill({ track, fit }: { track?: TrackReferenceOrPlaceholder; fit: "contain" | "cover" }) {
  if (!track || !("publication" in track) || !track.publication) return null
  return <VideoTrack trackRef={track as never} style={{ width: "100%", height: "100%", objectFit: fit }} />
}

function ProgramStage({ seats }: { seats: (string | null)[] }) {
  const screens = useTracks([{ source: Track.Source.ScreenShare, withPlaceholder: false }], { onlySubscribed: true })
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }], { onlySubscribed: true })
  // player 1 left, player 2 right, matching the scoreboard; anyone else after them
  const seatOf = (t: TrackReferenceOrPlaceholder) => {
    const i = seats.indexOf(t.participant.identity)
    return i === -1 ? 9 : i
  }
  const bySeat = (list: TrackReferenceOrPlaceholder[]) => {
    const out: (TrackReferenceOrPlaceholder | undefined)[] = [undefined, undefined]
    const rest: TrackReferenceOrPlaceholder[] = []
    for (const t of list) { const i = seatOf(t); if (i < 2 && !out[i]) out[i] = t; else rest.push(t) }
    for (const t of rest) { const free = out.findIndex((x) => !x); if (free === -1) break; out[free] = t }
    return out
  }
  const s = bySeat(screens)
  const c = bySeat(cams)
  // two 16:9 panels under the scoreboard (940x529 each); a player's camera sits in the corner of their panel,
  // or fills the panel when they aren't sharing a game screen
  const panels = [{ left: 13, side: "right" as const }, { left: 967, side: "left" as const }]
  return (
    <>
      {panels.map((pnl, i) => (
        <div key={i} style={{ position: "absolute", left: pnl.left, top: 330, width: 940, height: 529, borderRadius: 14, overflow: "hidden", background: "#0d0f16", boxShadow: "0 0 0 2px rgba(255,255,255,0.08)" }}>
          {s[i] ? <Fill track={s[i]} fit="contain" /> : c[i] ? <Fill track={c[i]} fit="cover" /> : null}
          {s[i] && c[i] && (
            <div style={{ position: "absolute", bottom: 14, [pnl.side]: 14, width: 256, height: 144, borderRadius: 10, overflow: "hidden", boxShadow: "0 0 0 2px rgba(255,255,255,0.35)" }}>
              <Fill track={c[i]} fit="cover" />
            </div>
          )}
        </div>
      ))}
    </>
  )
}

export default function ProgramPage() {
  return <Suspense fallback={null}><Program /></Suspense>
}
