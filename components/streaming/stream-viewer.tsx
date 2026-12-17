"use client"

import { useEffect, useRef, useState } from "react"
import { ConnectionState, RemoteTrack, Room, RoomEvent, Track } from "livekit-client"
import { Button } from "@/components/ui/button"
import { AlertTriangle, CircleDot, Volume2, VolumeX } from "lucide-react"

/*
  Plays a live MAJH Studio stream from its LiveKit room: the screen share fills the frame, the
  camera sits in the corner (or fills the frame when there is no screen), audio plays through
  hidden elements.

  Sound starts OFF for everyone; "Sound on" turns it on. The broadcaster watching their own stream
  (on the same computer) stays muted, because their shared screen audio would pick up this playback
  and loop it back as feedback.
*/

type Status = "connecting" | "playing" | "waiting" | "reconnecting" | "error"

export function StreamViewer({ sessionId, recorderKey }: { sessionId: string; recorderKey?: string }) {
  // recorder: the page LiveKit records (web egress). Sound on, no buttons, no captions.
  const recorder = !!recorderKey
  const screenRef = useRef<HTMLVideoElement>(null)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const audioBox = useRef<HTMLDivElement>(null)
  const roomRef = useRef<Room | null>(null)
  const [status, setStatus] = useState<Status>("connecting")
  const [error, setError] = useState<string | null>(null)
  const [hasScreen, setHasScreen] = useState(false)
  const [hasCamera, setHasCamera] = useState(false)
  const [soundOn, setSoundOn] = useState(false)
  const [isOwner, setIsOwner] = useState(false)
  const soundOnRef = useRef(!!recorderKey)

  useEffect(() => {
    let cancelled = false
    const room = new Room({ adaptiveStream: true, dynacast: true })
    roomRef.current = room

    const refresh = () => {
      let screen = false
      let camera = false
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          if (!pub.isSubscribed || !pub.track) continue
          if (pub.source === Track.Source.ScreenShare) screen = true
          if (pub.source === Track.Source.Camera) camera = true
        }
      }
      setHasScreen(screen)
      setHasCamera(camera)
      setStatus(screen || camera ? "playing" : "waiting")
    }

    const attach = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video) {
        const el = track.source === Track.Source.ScreenShare ? screenRef.current : cameraRef.current
        if (el) track.attach(el)
      } else if (track.kind === Track.Kind.Audio && audioBox.current) {
        const el = track.attach()
        el.muted = !soundOnRef.current
        audioBox.current.appendChild(el)
      }
      refresh()
    }
    const detach = (track: RemoteTrack) => {
      track.detach().forEach((el) => {
        if (el instanceof HTMLAudioElement) el.remove()
      })
      refresh()
    }

    room
      .on(RoomEvent.TrackSubscribed, (track) => attach(track))
      .on(RoomEvent.TrackUnsubscribed, (track) => detach(track))
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.Reconnecting, () => setStatus("reconnecting"))
      .on(RoomEvent.Reconnected, refresh)
      .on(RoomEvent.Disconnected, () => {
        if (!cancelled) setStatus("waiting")
      })

    ;(async () => {
      try {
        const res = await fetch("/api/studio/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, role: "viewer", recorderKey }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.token || !body.wsUrl) throw new Error(body.error || "Could not open the stream")
        if (cancelled) return
        setIsOwner(!!body.isOwner)
        await room.connect(body.wsUrl, body.token, { autoSubscribe: true })
        if (cancelled) {
          await room.disconnect()
          return
        }
        // Tracks already in the room when we joined.
        for (const p of room.remoteParticipants.values()) {
          for (const pub of p.trackPublications.values()) {
            if (pub.track) attach(pub.track as RemoteTrack)
          }
        }
        refresh()
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not open the stream")
          setStatus("error")
        }
      }
    })()

    return () => {
      cancelled = true
      roomRef.current = null
      if (room.state !== ConnectionState.Disconnected) void room.disconnect()
    }
  }, [sessionId, recorderKey])

  const cameraIsMain = hasCamera && !hasScreen

  return (
    <div className="absolute inset-0 bg-black">
      <video
        ref={screenRef}
        autoPlay
        playsInline
        muted
        className={hasScreen ? "absolute inset-0 h-full w-full object-contain" : "hidden"}
      />
      <video
        ref={cameraRef}
        autoPlay
        playsInline
        muted
        className={
          !hasCamera
            ? "hidden"
            : cameraIsMain
              ? "absolute inset-0 h-full w-full object-contain"
              : "absolute bottom-4 right-4 z-10 w-1/4 rounded-lg border-2 border-primary object-cover shadow-lg"
        }
      />
      <div ref={audioBox} className="hidden" />

      {status === "playing" && !recorder &&
        (isOwner ? (
          <div className="absolute bottom-4 left-4 z-20 flex items-center gap-2 rounded-md bg-black/70 px-3 py-1.5 text-xs text-white">
            <VolumeX className="h-4 w-4" />
            Your own stream: sound stays off here to avoid feedback
          </div>
        ) : (
          <Button
            size="sm"
            variant={soundOn ? "secondary" : "default"}
            className="absolute bottom-4 left-4 z-20"
            onClick={() => {
              const next = !soundOn
              soundOnRef.current = next
              setSoundOn(next)
              audioBox.current?.querySelectorAll("audio").forEach((a) => {
                a.muted = !next
              })
              if (next) void roomRef.current?.startAudio()
            }}
          >
            {soundOn ? <Volume2 className="mr-2 h-4 w-4" /> : <VolumeX className="mr-2 h-4 w-4" />}
            {soundOn ? "Sound on" : "Turn sound on"}
          </Button>
        ))}

      {status !== "playing" && !recorder && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-center text-white">
          {status === "error" ? (
            <div className="px-6">
              <AlertTriangle className="mx-auto mb-2 h-8 w-8 opacity-70" />
              <p>{error}</p>
            </div>
          ) : (
            <div>
              <CircleDot className="mx-auto mb-2 h-8 w-8 animate-pulse" />
              <p>
                {status === "reconnecting"
                  ? "Reconnecting…"
                  : status === "waiting"
                    ? "Waiting for the streamer's video…"
                    : "Connecting to stream…"}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
