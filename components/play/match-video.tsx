"use client"

import { useEffect, useState } from "react"
import { Track } from "livekit-client"
import {
  LiveKitRoom, GridLayout, ParticipantTile, RoomAudioRenderer, TrackToggle, useTracks, useLocalParticipant,
} from "@livekit/components-react"
import "@livekit/components-styles"
import { Loader2, Video } from "lucide-react"
import { Button } from "@/components/ui/button"

/*
  Video in a tournament match room (T-STREAM Rooms, D-036 step 4, LiveKit). Room name: match-<room id>.
  The token route asks the database who may join (public.livekit_grant, migration 165):
  the two players publish camera, mic and screen (gameplay); the tournament's staff watch, hidden.
  Camera starts off (D-033); each player turns it, the mic and screen sharing on themselves.
*/

type Grant = { token: string; url: string; kind: string }

export function MatchVideo({ roomId, watchOnly = false }: { roomId: string; watchOnly?: boolean }) {
  const [grant, setGrant] = useState<Grant | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [joined, setJoined] = useState(false)

  async function join() {
    setError(null)
    const res = await fetch("/api/livekit/token", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomName: `match-${roomId}` }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || "Couldn't join the video room."); return }
    setGrant(data as Grant); setJoined(true)
  }

  if (!joined || !grant) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
        <Video className="h-5 w-5 text-primary" />
        <div className="flex-1 text-sm">
          <p className="font-medium">Match video</p>
          <p className="text-muted-foreground">
            {watchOnly
              ? "Watch this table live. You join hidden: the players don't see you and nothing of yours is sent."
              : "See your opponent and share your game screen. Your camera stays off until you turn it on."}
          </p>
        </div>
        <Button onClick={join}>{watchOnly ? "Watch" : "Join video"}</Button>
        {error && <p className="w-full text-sm text-destructive">{error}</p>}
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-black" data-lk-theme="default">
      <LiveKitRoom
        token={grant.token}
        serverUrl={grant.url}
        connect
        video={false}
        audio={false}
        onDisconnected={() => setJoined(false)}
        onError={(e) => setError(e.message)}
        style={{ height: "auto" }}
      >
        <MatchStage canPublish={!watchOnly && grant.kind === "player"} />
        <RoomAudioRenderer />
      </LiveKitRoom>
      {error && <p className="p-2 text-sm text-destructive">{error}</p>}
    </div>
  )
}

function MatchStage({ canPublish }: { canPublish: boolean }) {
  const tracks = useTracks(
    [{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }],
    { onlySubscribed: false },
  )
  const { localParticipant } = useLocalParticipant()
  const [ready, setReady] = useState(false)
  useEffect(() => { if (localParticipant) setReady(true) }, [localParticipant])
  if (!ready) return <div className="flex h-48 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-white/60" /></div>
  return (
    <div>
      <div style={{ height: 360 }}>
        <GridLayout tracks={tracks}><ParticipantTile /></GridLayout>
      </div>
      {canPublish && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 p-2">
          <TrackToggle source={Track.Source.Microphone} initialState={false}>Mic</TrackToggle>
          <TrackToggle source={Track.Source.Camera} initialState={false}>Camera</TrackToggle>
          <TrackToggle source={Track.Source.ScreenShare} initialState={false}>Share game screen</TrackToggle>
        </div>
      )}
    </div>
  )
}
