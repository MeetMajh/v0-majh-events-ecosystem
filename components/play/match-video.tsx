"use client"

import { useEffect, useRef, useState } from "react"
import { Track, type RemoteParticipant } from "livekit-client"
import {
  LiveKitRoom, MediaDeviceMenu, RoomAudioRenderer, StartAudio, TrackToggle, VideoTrack, useLocalParticipant, useParticipants, useTracks,
  type TrackReference, type TrackReferenceOrPlaceholder,
} from "@livekit/components-react"
import "@livekit/components-styles"
import { FlipHorizontal2, Loader2, PictureInPicture2, RotateCw, Video } from "lucide-react"
import { canShareScreen } from "@/lib/streaming/use-media-devices"
import { nativeScreen } from "@/lib/native-screen"
import { NativeScreenShare } from "@/components/mobile/native-screen-share"
import { Button } from "@/components/ui/button"
import { MatchRecorder } from "@/components/play/match-recorder"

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
        <MatchStage canPublish={!watchOnly && grant.kind === "player"} roomName={`match-${roomId}`} />
        <RoomAudioRenderer />
        {/* phones block sound until a tap: this button appears only while sound is blocked */}
        <StartAudio label="Tap to hear the other players" className="m-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" />
      </LiveKitRoom>
      {error && <p className="p-2 text-sm text-destructive">{error}</p>}
    </div>
  )
}

function Feed({ track, fit, className }: { track?: TrackReferenceOrPlaceholder; fit: "contain" | "cover"; className?: string }) {
  if (!track || !("publication" in track) || !track.publication) return null
  return <VideoTrack trackRef={track as TrackReference} className={className} style={{ width: "100%", height: "100%", objectFit: fit }} />
}

/*
  Broadcast-style layout: each player gets a 16:9 panel. Their game screen fills it (never cropped); their camera
  sits small in the corner. With no game screen, the camera fills the panel. One panel per player, side by side.
*/
function baseIdentity(identity: string) {
  return identity.split("#")[0]
}

function MatchStage({ canPublish, roomName }: { canPublish: boolean; roomName: string }) {
  const [native, setNative] = useState(false)
  const screens = useTracks([{ source: Track.Source.ScreenShare, withPlaceholder: false }], { onlySubscribed: false })
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }], { onlySubscribed: false })
  const participants = useParticipants()
  const { localParticipant } = useLocalParticipant()
  const [ready, setReady] = useState(false)
  const [screenOk, setScreenOk] = useState(true)
  useEffect(() => { if (localParticipant) setReady(true) }, [localParticipant])
  useEffect(() => { setScreenOk(canShareScreen()); setNative(!!nativeScreen()) }, [])
  // your own phone's screen (the MAJH app joins it as `<you>#screen`): never play its sound back to you
  useEffect(() => {
    for (const p of participants) {
      if (!p.isLocal && baseIdentity(p.identity) === localParticipant?.identity && p.identity !== localParticipant?.identity) {
        ;(p as RemoteParticipant).setVolume(0, Track.Source.ScreenShareAudio)
      }
    }
  }, [participants, localParticipant])
  if (!ready) return <div className="flex aspect-video items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-white/60" /></div>

  // players who can publish (staff watch hidden and never appear); you first
  // a screen shared from the MAJH app arrives as a second participant `<user>#screen`: it joins its owner's panel
  const people = participants
    .filter((p) => p.permissions?.canPublish !== false && !p.identity.includes("#"))
    .sort((a, b) => (a.isLocal === b.isLocal ? a.identity.localeCompare(b.identity) : a.isLocal ? -1 : 1))
    .slice(0, 4)

  return (
    <div>
      {/* 1v1: side by side; a pod of 3-4: two by two (also on phones, so everyone stays on one screen) */}
      <div className={`grid gap-1 p-1 ${people.length > 2 ? "grid-cols-2" : people.length > 1 ? "sm:grid-cols-2" : ""}`}>
        {people.map((p) => {
          const screen = screens.find((t) => t.participant.identity === p.identity)
            ?? screens.find((t) => baseIdentity(t.participant.identity) === p.identity)
          const cam = cams.find((t) => t.participant.identity === p.identity)
          return (
            <PanelBox
              key={p.identity}
              viewKey={`${roomName}:${p.isLocal ? "me" : p.identity}`}
              popOut={!p.isLocal && !!(screen || cam)}
              label={p.isLocal ? "You" : p.name || "Opponent"}
              media={<>
                {screen ? <Feed track={screen} fit="contain" /> : cam ? <Feed track={cam} fit="cover" /> : (
                  <div className="flex h-full items-center justify-center text-sm text-white/50">
                    {p.isLocal ? "Turn on your camera or share your game screen" : "Camera off"}
                  </div>
                )}
                {screen && cam && (
                  <div className="absolute bottom-2 right-2 aspect-video w-1/4 min-w-[96px] overflow-hidden rounded-md border border-white/30 shadow-lg">
                    <Feed track={cam} fit="cover" />
                  </div>
                )}
              </>}
            />
          )
        })}
        {people.length === 0 && <div className="flex aspect-video items-center justify-center text-sm text-white/50">Nobody is in the room yet.</div>}
      </div>
      {canPublish && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 p-2">
          <TrackToggle source={Track.Source.Microphone} initialState={false}>Mic</TrackToggle>
          <MediaDeviceMenu kind="audioinput" title="Choose microphone" />
          <TrackToggle source={Track.Source.Camera} initialState={false}>Camera</TrackToggle>
          {/* front/back camera on phones and tablets; USB and wireless webcams the device sees */}
          <MediaDeviceMenu kind="videoinput" title="Choose camera" />
          {screenOk ? (
            <TrackToggle source={Track.Source.ScreenShare} initialState={false}>Share game screen</TrackToggle>
          ) : native ? (
            <NativeScreenShare roomName={roomName} compact />
          ) : (
            <span className="text-xs text-white/60">
              A phone or tablet browser can&apos;t share its screen: point your camera at your game, or use the MAJH app
              (<a href="/help#majh-app" className="underline">how</a>) to share it.
            </span>
          )}
        </div>
      )}
      {canPublish && <MatchRecorder title={`Match ${new Date().toLocaleDateString()}`} />}
    </div>
  )
}

/*
  A player's panel. Rotate and Mirror change only how YOU see this panel (a camera pointed down at the table shows the
  board upside down to the other side; a front camera can show text backwards). The choice is remembered on this device
  for this room. On the opponent's panel, "Pop out" floats their video over other apps (Picture-in-Picture), so a player
  on a phone or tablet can switch to the game app and still see the other player; where it isn't available it isn't shown.
*/
type View = { rot: number; mirror: boolean }
function readView(key: string): View {
  try {
    const v = JSON.parse(localStorage.getItem(`majh:view:${key}`) ?? "null")
    if (v && typeof v.rot === "number") return { rot: v.rot % 360, mirror: !!v.mirror }
  } catch { /* storage unavailable */ }
  return { rot: 0, mirror: false }
}

function PanelBox({ popOut, label, media, viewKey }: { popOut: boolean; label: string; media: React.ReactNode; viewKey: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [pipOk, setPipOk] = useState(false)
  const [view, setView] = useState<View>({ rot: 0, mirror: false })
  useEffect(() => { setPipOk(typeof document !== "undefined" && "pictureInPictureEnabled" in document && document.pictureInPictureEnabled) }, [])
  useEffect(() => { setView(readView(viewKey)) }, [viewKey])
  function change(next: View) {
    setView(next)
    try { localStorage.setItem(`majh:view:${viewKey}`, JSON.stringify(next)) } catch { /* storage unavailable */ }
  }
  async function pop() {
    const v = box.current?.querySelector("video")
    if (!v) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await v.requestPictureInPicture()
    } catch {
      /* the browser refused (e.g. the video isn't playing yet) */
    }
  }
  const sideways = view.rot % 180 !== 0
  return (
    <div ref={box} className="relative aspect-video overflow-hidden rounded-md bg-neutral-900">
      <div
        className="absolute inset-0"
        style={{
          transform: `rotate(${view.rot}deg) scaleX(${view.mirror ? -1 : 1})${sideways ? " scale(0.5625)" : ""}`,
          transition: "transform 150ms ease",
        }}
      >
        {media}
      </div>
      <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{label}</span>
      <div className="absolute right-2 top-2 flex gap-1">
        <button type="button" title="Rotate this view" aria-label="Rotate this view" onClick={() => change({ ...view, rot: (view.rot + 90) % 360 })}
          className="rounded bg-black/60 p-1 text-white"><RotateCw className="h-3.5 w-3.5" /></button>
        <button type="button" title="Mirror this view" aria-label="Mirror this view" onClick={() => change({ ...view, mirror: !view.mirror })}
          className={`rounded p-1 text-white ${view.mirror ? "bg-primary/80" : "bg-black/60"}`}><FlipHorizontal2 className="h-3.5 w-3.5" /></button>
        {popOut && pipOk && (
          <button type="button" onClick={pop} className="flex items-center gap-1 rounded bg-black/60 px-2 py-0.5 text-xs text-white">
            <PictureInPicture2 className="h-3.5 w-3.5" /> Pop out
          </button>
        )}
      </div>
    </div>
  )
}
