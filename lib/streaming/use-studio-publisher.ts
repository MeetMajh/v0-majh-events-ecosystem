"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  ConnectionState,
  LocalTrackPublication,
  Room,
  RoomEvent,
  Track,
  type TrackPublishOptions,
} from "livekit-client"

/*
  Sends the studio's captured media to the stream's LiveKit room.

  The studio page owns the MediaStreams (it captures them for its own preview); this hook only
  publishes their tracks while the stream is live and unpublishes them when they go away. It never
  stops a track itself, so the preview keeps working after going off air.

  Screen share is tuned for game and card text (MTG Arena, Master Duel): sent as "detail" content
  at up to 1080p30 and 4 Mbps, keeping resolution and dropping frames first when bandwidth is tight.
  Without this, WebRTC treats a screen like a camera and blurs text to keep motion smooth.
*/

export type PublisherState = "idle" | "connecting" | "live" | "reconnecting" | "error"

const SCREEN_VIDEO: TrackPublishOptions = {
  source: Track.Source.ScreenShare,
  simulcast: false,
  videoEncoding: { maxBitrate: 4_000_000, maxFramerate: 30 },
  degradationPreference: "maintain-resolution",
}
const SCREEN_AUDIO: TrackPublishOptions = { source: Track.Source.ScreenShareAudio, dtx: false, red: true }
const CAMERA: TrackPublishOptions = {
  source: Track.Source.Camera,
  simulcast: true,
  videoEncoding: { maxBitrate: 1_700_000, maxFramerate: 30 },
}
const MIC: TrackPublishOptions = { source: Track.Source.Microphone }

function wanted(screen: MediaStream | null, camera: MediaStream | null) {
  const list: { track: MediaStreamTrack; options: TrackPublishOptions }[] = []
  const sv = screen?.getVideoTracks()[0]
  if (sv) {
    try {
      sv.contentHint = "detail"
    } catch {
      /* older browsers */
    }
    list.push({ track: sv, options: SCREEN_VIDEO })
  }
  const sa = screen?.getAudioTracks()[0]
  if (sa) list.push({ track: sa, options: SCREEN_AUDIO })
  const cv = camera?.getVideoTracks()[0]
  if (cv) list.push({ track: cv, options: CAMERA })
  const ca = camera?.getAudioTracks()[0]
  if (ca) list.push({ track: ca, options: MIC })
  return list.filter((w) => w.track.readyState === "live")
}

export function useStudioPublisher(screenStream: MediaStream | null, cameraStream: MediaStream | null) {
  const roomRef = useRef<Room | null>(null)
  const published = useRef(new Map<string, LocalTrackPublication>())
  const [state, setState] = useState<PublisherState>("idle")
  const [error, setError] = useState<string | null>(null)
  const [viewers, setViewers] = useState(0)
  const sessionRef = useRef<string | null>(null)

  const sync = useCallback(async () => {
    const room = roomRef.current
    if (!room || room.state !== ConnectionState.Connected) return
    const want = wanted(screenStream, cameraStream)
    const wantIds = new Set(want.map((w) => w.track.id))

    for (const [id, pub] of published.current) {
      if (!wantIds.has(id) && pub.track) {
        await room.localParticipant.unpublishTrack(pub.track, false).catch(() => undefined)
        published.current.delete(id)
      }
    }
    for (const w of want) {
      if (published.current.has(w.track.id)) continue
      try {
        const pub = await room.localParticipant.publishTrack(w.track, w.options)
        published.current.set(w.track.id, pub)
      } catch (err) {
        console.error("[studio] could not publish", w.options.source, err)
      }
    }
  }, [screenStream, cameraStream])

  const countViewers = useCallback(() => {
    const room = roomRef.current
    setViewers(room ? room.remoteParticipants.size : 0)
  }, [])

  /** Connect to the session's room and start sending. Resolves null on success, else the reason. */
  const start = useCallback(
    async (sessionId: string): Promise<string | null> => {
      if (roomRef.current) return null
      setError(null)
      setState("connecting")
      try {
        const res = await fetch("/api/studio/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, role: "publisher" }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.token || !body.wsUrl) {
          throw new Error(body.error || "Could not get permission to broadcast")
        }
        const room = new Room({ adaptiveStream: false, dynacast: true })
        room
          .on(RoomEvent.Reconnecting, () => setState("reconnecting"))
          .on(RoomEvent.Reconnected, () => {
            setState("live")
            void sync()
          })
          .on(RoomEvent.Disconnected, () => {
            if (roomRef.current === room) {
              roomRef.current = null
              published.current.clear()
              setState("idle")
            }
          })
          .on(RoomEvent.ParticipantConnected, countViewers)
          .on(RoomEvent.ParticipantDisconnected, countViewers)
        await room.connect(body.wsUrl, body.token)
        roomRef.current = room
        sessionRef.current = sessionId
        setState("live")
        countViewers()
        return null
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not start the broadcast"
        setError(message)
        setState("error")
        return message
      }
    },
    [sync, countViewers],
  )

  /** Stop sending and leave the room. The captured media is left running for the preview. */
  const stop = useCallback(async () => {
    const room = roomRef.current
    roomRef.current = null
    sessionRef.current = null
    published.current.clear()
    if (room) await room.disconnect(false)
    setState("idle")
    setViewers(0)
  }, [])

  // Publish whatever is captured whenever the sources change while live.
  useEffect(() => {
    if (state === "live") void sync()
  }, [state, sync])

  // Tell the server this broadcast is still on air (every 30 s). Without it, the database sweep
  // ends the session 3 minutes after the tab closes, so viewers never see a dead "live" stream.
  useEffect(() => {
    if (state !== "live" && state !== "reconnecting") return
    const beat = () => {
      const sessionId = sessionRef.current
      if (!sessionId) return
      void fetch("/api/studio/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "heartbeat", sessionId }),
      }).catch(() => undefined)
    }
    beat()
    const timer = setInterval(beat, 30_000)
    return () => clearInterval(timer)
  }, [state])

  // Leave the room if the page is closed.
  useEffect(() => {
    return () => {
      void roomRef.current?.disconnect(false)
    }
  }, [])

  return { start, stop, state, error, viewers }
}
