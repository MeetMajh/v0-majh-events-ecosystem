"use client"

import { useEffect, useRef, useState } from "react"
import { ConnectionState, RemoteTrack, Room, RoomEvent, Track } from "livekit-client"
import { Button } from "@/components/ui/button"
import { AlertTriangle, CircleDot, Volume2 } from "lucide-react"

/*
  Plays a live MAJH Studio stream from its LiveKit room: the screen share fills the frame, the
  camera sits in the corner (or fills the frame when there is no screen), audio plays through
  hidden elements. Browsers block sound until the viewer interacts, so a "Tap for sound" button
  appears when needed.
*/

type Status = "connecting" | "playing" | "waiting" | "reconnecting" | "error"

export function StreamViewer({ sessionId }: { sessionId: string }) {
  const screenRef = useRef<HTMLVideoElement>(null)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const audioBox = useRef<HTMLDivElement>(null)
  const roomRef = useRef<Room | null>(null)
  const [status, setStatus] = useState<Status>("connecting")
  const [error, setError] = useState<string | null>(null)
  const [hasScreen, setHasScreen] = useState(false)
  const [hasCamera, setHasCamera] = useState(false)
  const [needsAudioTap, setNeedsAudioTap] = useState(false)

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
      .on(RoomEvent.AudioPlaybackStatusChanged, () => setNeedsAudioTap(!room.canPlaybackAudio))
      .on(RoomEvent.Disconnected, () => {
        if (!cancelled) setStatus("waiting")
      })

    ;(async () => {
      try {
        const res = await fetch("/api/studio/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, role: "viewer" }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.token || !body.wsUrl) throw new Error(body.error || "Could not open the stream")
        if (cancelled) return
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
        setNeedsAudioTap(!room.canPlaybackAudio)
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
  }, [sessionId])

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

      {needsAudioTap && status === "playing" && (
        <Button
          size="sm"
          className="absolute bottom-4 left-4 z-20"
          onClick={() => void roomRef.current?.startAudio().then(() => setNeedsAudioTap(false))}
        >
          <Volume2 className="mr-2 h-4 w-4" />
          Tap for sound
        </Button>
      )}

      {status !== "playing" && (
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
