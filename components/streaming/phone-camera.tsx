"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ConnectionState, LocalAudioTrack, LocalVideoTrack, Room, RoomEvent, Track, createLocalAudioTrack, createLocalVideoTrack } from "livekit-client"
import { Loader2, Mic, MicOff, RefreshCw, Smartphone, Square, Video } from "lucide-react"
import { Button } from "@/components/ui/button"

/*
  The phone side of "use my phone as a camera". Checks the link (GET /api/studio/phone), then on "Start camera" asks for
  the camera, gets a send-only pass (role "phone") and sends the video to the relay room the Studio is watching.
  The back camera is the default (pointing at a table or a board); "Flip" switches. The microphone is off unless the
  creator turns it on here. The screen is kept awake while sending.
*/

type Phase = "checking" | "ready" | "starting" | "live" | "stopped" | "error"

export function PhoneCamera({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>("checking")
  const [error, setError] = useState<string | null>(null)
  const [owner, setOwner] = useState<string>("")
  const [facing, setFacing] = useState<"environment" | "user">("environment")
  const [micOn, setMicOn] = useState(false)
  const [connection, setConnection] = useState<string>("")
  const videoRef = useRef<HTMLVideoElement>(null)
  const roomRef = useRef<Room | null>(null)
  const videoTrack = useRef<LocalVideoTrack | null>(null)
  const audioTrack = useRef<LocalAudioTrack | null>(null)
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null)

  useEffect(() => {
    fetch(`/api/studio/phone?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((r) => {
        if (r.ok) {
          setOwner(r.owner)
          setPhase("ready")
        } else {
          setError(r.reason ?? "This camera link doesn't work.")
          setPhase("error")
        }
      })
      .catch(() => {
        setError("No connection. Check the phone's internet and reload.")
        setPhase("error")
      })
    return () => {
      void stop(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  async function keepAwake() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }
      wakeLock.current = (await nav.wakeLock?.request("screen")) ?? null
    } catch {
      /* not supported: the phone may dim; tapping the screen keeps it on */
    }
  }

  async function start() {
    setPhase("starting")
    setError(null)
    try {
      const video = await createLocalVideoTrack({ facingMode: facing, resolution: { width: 1280, height: 720, frameRate: 30 } })
      videoTrack.current = video
      if (videoRef.current) video.attach(videoRef.current)

      const res = await fetch("/api/studio/phone", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "token", token, role: "phone" }),
      })
      const pass = await res.json()
      if (!pass.ok) throw new Error(pass.reason ?? "This camera link stopped working.")

      const room = new Room({ adaptiveStream: false, dynacast: false })
      roomRef.current = room
      room.on(RoomEvent.ConnectionStateChanged, (s: ConnectionState) => setConnection(s))
      room.on(RoomEvent.Disconnected, () => setPhase((p) => (p === "live" ? "stopped" : p)))
      await room.connect(pass.url, pass.token)
      await room.localParticipant.publishTrack(video, { source: Track.Source.Camera, simulcast: false, videoEncoding: { maxBitrate: 2_500_000, maxFramerate: 30 } })
      if (micOn) await publishMic(room)
      await keepAwake()
      setPhase("live")
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ""
      setError(
        name === "NotAllowedError" ? "Camera blocked. Allow the camera for majhevents.com in your browser settings, then tap Start camera again."
        : name === "NotReadableError" ? "Another app is using the camera. Close it and try again."
        : e instanceof Error ? e.message : "Couldn't start the camera.",
      )
      await stop(true)
      setPhase("ready")
    }
  }

  async function publishMic(room: Room) {
    const mic = await createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true })
    audioTrack.current = mic
    await room.localParticipant.publishTrack(mic, { source: Track.Source.Microphone })
  }

  async function toggleMic() {
    const room = roomRef.current
    if (!room || phase !== "live") {
      setMicOn((m) => !m)
      return
    }
    if (audioTrack.current) {
      await room.localParticipant.unpublishTrack(audioTrack.current, true)
      audioTrack.current = null
      setMicOn(false)
    } else {
      await publishMic(room).then(() => setMicOn(true)).catch(() => setError("Couldn't turn the microphone on."))
    }
  }

  async function flip() {
    const next = facing === "environment" ? "user" : "environment"
    setFacing(next)
    if (!videoTrack.current) return // before starting: just choose which camera to start with
    await videoTrack.current.restartTrack({ facingMode: next }).catch(() => setError("This phone has one camera."))
  }

  async function stop(silent = false) {
    await roomRef.current?.disconnect().catch(() => undefined)
    roomRef.current = null
    videoTrack.current?.stop()
    audioTrack.current?.stop()
    videoTrack.current = null
    audioTrack.current = null
    await wakeLock.current?.release().catch(() => undefined)
    wakeLock.current = null
    if (!silent) setPhase("stopped")
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-black text-white">
      <div className="relative flex-1">
        <video ref={videoRef} autoPlay playsInline muted className={`h-full max-h-[70dvh] w-full object-contain ${facing === "user" ? "-scale-x-100" : ""}`} />
        {phase !== "live" && phase !== "starting" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <Smartphone className="h-12 w-12 text-white/70" />
            {phase === "checking" && <p className="text-white/80">Checking the link…</p>}
            {phase === "ready" && (
              <>
                <p className="text-lg font-semibold">Use this phone as {owner}&apos;s MAJH Studio camera</p>
                <p className="max-w-sm text-sm text-white/70">
                  Tap Start camera and allow the camera. Point the phone at your board, table or face; the Studio shows it as
                  &quot;Phone camera&quot;. Keep this page open while you stream.
                </p>
              </>
            )}
            {phase === "stopped" && <p className="text-white/80">Stopped. Tap Start camera to send again.</p>}
            {phase === "error" && (
              <>
                <p className="font-semibold">This camera link doesn&apos;t work</p>
                <p className="max-w-sm text-sm text-white/70">{error}</p>
                <Link href="/dashboard/studio" className="text-sm underline">Open MAJH Studio</Link>
              </>
            )}
          </div>
        )}
        {phase === "live" && (
          <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-red-600 px-3 py-1 text-xs font-bold">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" /> SENDING TO STUDIO
            {connection && connection !== "connected" ? ` · ${connection}` : ""}
          </div>
        )}
      </div>

      {error && phase !== "error" && <p className="px-4 py-2 text-center text-sm text-red-300">{error}</p>}

      {phase !== "error" && phase !== "checking" && (
        <div className="grid grid-cols-3 gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {phase === "live" ? (
            <Button variant="destructive" onClick={() => void stop()}><Square className="mr-2 h-4 w-4" />Stop</Button>
          ) : (
            <Button onClick={start} disabled={phase === "starting"}>
              {phase === "starting" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Video className="mr-2 h-4 w-4" />}
              Start camera
            </Button>
          )}
          <Button variant="secondary" onClick={flip} disabled={phase === "starting"}>
            <RefreshCw className="mr-2 h-4 w-4" />{phase === "live" ? "Flip" : facing === "environment" ? "Back cam" : "Front cam"}
          </Button>
          <Button variant="secondary" onClick={toggleMic}>
            {micOn ? <Mic className="mr-2 h-4 w-4" /> : <MicOff className="mr-2 h-4 w-4" />}
            {micOn ? "Mic on" : "Mic off"}
          </Button>
        </div>
      )}
    </div>
  )
}
