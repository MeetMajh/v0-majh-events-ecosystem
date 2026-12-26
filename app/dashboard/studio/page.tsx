"use client"

import { useState, useRef, useEffect, useCallback, Suspense } from "react"
import useSWR from "swr"
import { ErrorBoundary, type FallbackProps } from "react-error-boundary"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Slider } from "@/components/ui/slider"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  Radio,
  Video,
  Camera,
  Monitor,
  Mic,
  MicOff,
  VideoOff,
  Settings,
  Layers,
  Users,
  MessageSquare,
  Scissors,
  Globe,
  Lock,
  Copy,
  ExternalLink,
  Maximize,
  Minimize,
  LayoutGrid,
  Square,
  CircleDot,
  StopCircle,
  AlertTriangle,
  Check,
  Gamepad2,
  RefreshCw,
  Smartphone,
} from "lucide-react"
import Link from "next/link"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import type { StreamSession, StreamLayout } from "@/lib/majh-studio-actions"
import { useStudioPublisher } from "@/lib/streaming/use-studio-publisher"
import { cameraConstraints, canShareScreen, useMediaDevices } from "@/lib/streaming/use-media-devices"
import { RECORDER_OPTIONS, recorderMimeType, uploadVideo } from "@/lib/media/upload-video"
import { usePhoneCamera } from "@/lib/streaming/use-phone-camera"
import { useWakeLock } from "@/lib/use-wake-lock"
import { PhoneGameStream } from "@/components/mobile/phone-game-stream"
import { NativeScreenShare } from "@/components/mobile/native-screen-share"
import { nativeScreen, usePipMode } from "@/lib/native-screen"
import { StudioChatFeed } from "@/components/streaming/studio-chat-feed"
import { StreamViewer } from "@/components/streaming/stream-viewer"
import { StillThereGuard } from "@/components/streaming/still-there-guard"
import { useStreamEngagement } from "@/lib/streaming/use-engagement"
import { watchUrl } from "@/lib/streaming/kinds"

/** The broadcaster's view of their own counts (live from stream_stats; this page is not counted). */
function StudioViewerBadge({ sessionId }: { sessionId: string }) {
  const { stats } = useStreamEngagement("studio", sessionId, { track: false })
  return (
    <Badge variant="secondary">
      {stats.viewers_now} watching · {stats.total_views} views · {stats.likes} likes
    </Badge>
  )
}

const fetcher = (url: string) => fetch(url).then(res => res.json())

type StreamSource = "screen" | "camera" | "both"
type LayoutType = "fullscreen" | "picture_in_picture" | "side_by_side"

// react-error-boundary v6 passes `error: unknown` (anything can be thrown).
function StudioErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center max-w-md mx-auto p-6">
        <h2 className="text-2xl font-bold mb-4">Something went wrong</h2>
        <p className="text-muted-foreground mb-4">{(error instanceof Error && error.message) || "An error occurred loading MAJH Studio"}</p>
        <Button onClick={resetErrorBoundary}>Try Again</Button>
      </div>
    </div>
  )
}

function fmtClock(total: number) {
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = String(total % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
}

function MajhStudioContent() {
  // Refs
  const screenVideoRef = useRef<HTMLVideoElement>(null)
  const cameraVideoRef = useRef<HTMLVideoElement>(null)
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  
  // Media state
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null)
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [combinedStream, setCombinedStream] = useState<MediaStream | null>(null)
  
  // Recording state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordedChunksRef = useRef<Blob[]>([])
  const [isRecording, setIsRecording] = useState(false)
  // Device recording standing in for the cloud recorder (LiveKit out of recording minutes or recorders): started by
  // itself at Go Live and uploaded as the stream's replay at End.
  const autoReplayRef = useRef(false)
  const [replayUpload, setReplayUpload] = useState<number | null>(null)
  // the last local recording: saved into the media library (or downloaded) when the creator chooses
  // chunks: one per second (MediaRecorder timeslice 1000), so "keep the first N seconds" is exact to a second
  const [recording, setRecording] = useState<{ blob: Blob; url: string; ext: string; chunks: Blob[]; type: string } | null>(null)
  const [keepSeconds, setKeepSeconds] = useState(0)
  const [saving, setSaving] = useState<number | null>(null)
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  const [clipping, setClipping] = useState(false)
  
  // UI state
  const [isSettingUp, setIsSettingUp] = useState(false)
  const [isLive, setIsLive] = useState(false)
  // a phone or tablet keeps its screen on while live
  useWakeLock(isLive)
  const [isMicEnabled, setIsMicEnabled] = useState(true)
  const [isCameraEnabled, setIsCameraEnabled] = useState(true)
  const [streamSource, setStreamSource] = useState<StreamSource>("both")
  // Which camera and microphone: front/back on phones and tablets, any USB or wireless webcam the device sees
  const { cameras, mics, refresh: refreshDevices } = useMediaDevices()
  const [cameraId, setCameraId] = useState<string | null>(null)
  const [micId, setMicId] = useState<string | null>(null)
  const [facing, setFacing] = useState<"front" | "back">("front")
  const [screenShareOk, setScreenShareOk] = useState(true)
  // inside the MAJH app (iPhone, iPad, Android) the whole screen can be shared natively
  const [nativeApp, setNativeApp] = useState(false)
  // the MAJH app floating over a game while live: a compact view (live, viewers, chat)
  const pip = usePipMode()
  const [viewerPreview, setViewerPreview] = useState(false)
  useEffect(() => { setNativeApp(!!nativeScreen()) }, [])
  // a phone as a camera: scan a code, the phone's camera shows up as "Phone camera" (/api/studio/phone)
  const phone = usePhoneCamera()
  const isPhoneTrack = (t: MediaStreamTrack) => t === phone.phoneTrack || t === phone.phoneAudio
  const [showGameStream, setShowGameStream] = useState(false)
  useEffect(() => {
    const ok = canShareScreen()
    setScreenShareOk(ok)
    if (!ok) setStreamSource("camera") // phones and tablets can't share their screen from a browser
  }, [])
  const [layoutType, setLayoutType] = useState<LayoutType>("picture_in_picture")
  const [cameraPosition, setCameraPosition] = useState<"top_left" | "top_right" | "bottom_left" | "bottom_right">("bottom_right")
  const [cameraSize, setCameraSize] = useState(25) // percentage
  const [showOverlay, setShowOverlay] = useState(true)
  const [copiedLink, setCopiedLink] = useState(false)
  
  // Form state
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [gameId, setGameId] = useState<string>("")
  const [isPublic, setIsPublic] = useState(true)
  const [allowChat, setAllowChat] = useState(true)
  const [allowClips, setAllowClips] = useState(true)

  // Data fetching
  const { data: sessionData, mutate: mutateSession } = useSWR<{ data: StreamSession | null }>(
    "/api/studio/session",
    fetcher
  )
  const { data: gamesData } = useSWR<{ data: any[] }>("/api/games", fetcher)

  const session = sessionData?.data
  const games = gamesData?.data || []

  // Sends the captured screen/camera/mic to the stream's LiveKit room while live.
  const publisher = useStudioPublisher(screenStream, cameraStream)

  // Load session data into form
  useEffect(() => {
    if (session) {
      setTitle(session.title || "")
      setDescription(session.description || "")
      setGameId(session.game_id || "")
      setIsPublic(session.visibility === "public")
      setAllowChat(session.chat_enabled)
      setAllowClips(session.clips_enabled)
      setIsLive(session.status === "live")
    }
  }, [session])

  // ─────────────────────────────────────────────────────────────────────────────
  // Sync streams with video elements (critical for preview to work)
  // ─────────────────────────────────────────────────────────────────────────────
  
  useEffect(() => {
    if (screenStream && screenVideoRef.current) {
      screenVideoRef.current.srcObject = screenStream
      screenVideoRef.current.play().catch(console.error)
    }
  }, [screenStream])

  useEffect(() => {
    if (cameraStream && cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = cameraStream
      cameraVideoRef.current.play().catch(console.error)
    }
  }, [cameraStream])

  // ─────────────────────────────────────────────────────────────────────────────
  // Media Capture
  // ─────────────────────────────────────────────────────────────────────────────

  const startScreenCapture = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { 
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 }
        },
        audio: true,
      })
      
      setScreenStream(stream)
      
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream
      }

      // Handle when user stops sharing via browser UI
      stream.getVideoTracks()[0].onended = () => {
        stopScreenCapture()
      }

      return stream
    } catch (err) {
      console.error("Screen capture error:", err)
      return null
    }
  }

  const stopScreenCapture = () => {
    if (screenStream) {
      screenStream.getTracks().forEach(track => track.stop())
      setScreenStream(null)
    }
  }

  const startCameraCapture = async (choice?: { cameraId?: string | null; micId?: string | null; facing?: "front" | "back" }) => {
    const cam = choice && "cameraId" in choice ? choice.cameraId ?? null : cameraId
    const mic = choice && "micId" in choice ? choice.micId ?? null : micId
    const face = choice?.facing ?? facing
    try {
      let stream: MediaStream
      if (cam === "phone" || mic === "phone") {
        // the phone's video (and its mic, if chosen) with this computer's camera/mic for whatever the phone isn't giving
        if (cam === "phone" && !phone.phoneTrack) throw new Error("phone_not_sending")
        if (mic === "phone" && !phone.phoneAudio) throw new Error("phone_mic_off")
        const local = await navigator.mediaDevices.getUserMedia({
          video: cam === "phone" ? false : cameraConstraints(cam, face),
          audio: mic === "phone" ? false : mic ? { deviceId: { exact: mic } } : true,
        })
        stream = new MediaStream([
          ...(cam === "phone" ? [phone.phoneTrack!] : local.getVideoTracks()),
          ...(mic === "phone" ? [phone.phoneAudio!] : local.getAudioTracks()),
        ])
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(cam, face),
          audio: mic ? { deviceId: { exact: mic } } : true,
        })
      }
      // swap: the new camera starts before the old one stops, so a live stream never goes dark
      const old = cameraStream
      const audio = stream.getAudioTracks()[0]
      if (audio) audio.enabled = isMicEnabled
      setCameraStream(stream)
      setIsCameraEnabled(true)
      // stop this computer's old tracks; the phone's tracks belong to the phone and keep running
      old?.getTracks().forEach((t) => { if (!isPhoneTrack(t) && !stream.getTracks().includes(t)) t.stop() })

      if (cameraVideoRef.current) {
        cameraVideoRef.current.srcObject = stream
      }
      // names of cameras and mics are only readable after the first permission
      void refreshDevices()
      const used = stream.getVideoTracks()[0]?.getSettings().deviceId
      if (used && !cam) setCameraId(null)
      return stream
    } catch (err) {
      console.error("Camera capture error:", err)
      const name = err instanceof DOMException ? err.name : ""
      const msg = err instanceof Error ? err.message : ""
      toast.error(
        msg === "phone_not_sending" ? "The phone isn't sending yet: open the link on the phone and tap Start camera."
        : msg === "phone_mic_off" ? "The phone's microphone is off: tap Mic on the phone first."
        : name === "NotAllowedError" ? "Camera blocked: allow the camera for majhevents.com in your browser settings."
        : name === "NotReadableError" ? "That camera is in use by another app. Close it there and try again."
        : name === "OverconstrainedError" || name === "NotFoundError" ? "That camera isn't available any more. Pick another one."
        : "Couldn't start the camera.",
      )
      return null
    }
  }

  // The phone stopped sending while it was the camera (or mic): fall back to this computer's, without ending the stream
  useEffect(() => {
    if ((cameraId === "phone" && !phone.phoneTrack) || (micId === "phone" && !phone.phoneAudio)) {
      const back = { cameraId: cameraId === "phone" && !phone.phoneTrack ? null : cameraId, micId: micId === "phone" && !phone.phoneAudio ? null : micId }
      setCameraId(back.cameraId)
      setMicId(back.micId)
      if (cameraStream) {
        toast.warning("The phone stopped sending. Switched back to this computer's camera and mic.")
        void startCameraCapture(back)
      }
    } else if (cameraStream && ((cameraId === "phone" && !cameraStream.getVideoTracks().includes(phone.phoneTrack!))
      || (micId === "phone" && !cameraStream.getAudioTracks().includes(phone.phoneAudio!)))) {
      // the phone reconnected with new tracks: pick them up
      void startCameraCapture()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone.phoneTrack, phone.phoneAudio])

  // Changing the camera or mic restarts only the camera stream; while live, the new one is sent in its place
  const chooseCamera = (id: string | null, face?: "front" | "back") => {
    setCameraId(id)
    if (face) setFacing(face)
    if (cameraStream) void startCameraCapture({ cameraId: id, facing: face })
  }
  const chooseMic = (id: string | null) => {
    setMicId(id)
    if (cameraStream) void startCameraCapture({ micId: id })
  }
  const flipCamera = () => {
    const next = facing === "front" ? "back" : "front"
    const match = cameras.find((c) => c.facing === next)
    chooseCamera(match?.deviceId ?? null, next)
  }

  const stopCameraCapture = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(track => { if (!isPhoneTrack(track)) track.stop() })
      setCameraStream(null)
    }
  }

  const toggleMic = () => {
    if (cameraStream) {
      const audioTrack = cameraStream.getAudioTracks()[0]
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled
        setIsMicEnabled(audioTrack.enabled)
      }
    }
    if (screenStream) {
      const audioTrack = screenStream.getAudioTracks()[0]
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled
      }
    }
  }

  const toggleCamera = () => {
    if (cameraStream) {
      const videoTrack = cameraStream.getVideoTracks()[0]
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled
        setIsCameraEnabled(videoTrack.enabled)
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Recording
  // ─────────────────────────────────────────────────────────────────────────────

  const startRecording = (auto = false) => {
    const streamToRecord = screenStream || cameraStream
    if (!streamToRecord) {
      if (!auto) toast.error("No video source to record")
      return false
    }

    try {
      recordedChunksRef.current = []
      const mimeType = recorderMimeType()
      const mediaRecorder = new MediaRecorder(streamToRecord, { ...RECORDER_OPTIONS, ...(mimeType ? { mimeType } : {}) })
      
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          recordedChunksRef.current.push(event.data)
        }
      }
      
      mediaRecorder.onstop = () => {
        const type = mediaRecorder.mimeType || mimeType || "video/webm"
        const blob = new Blob(recordedChunksRef.current, { type: type.split(";")[0] })
        setRecording((old) => {
          if (old) URL.revokeObjectURL(old.url)
          return { blob, url: URL.createObjectURL(blob), ext: type.includes("mp4") ? "mp4" : "webm", chunks: [...recordedChunksRef.current], type: type.split(";")[0] }
        })
        setKeepSeconds(recordedChunksRef.current.length)
        setSavedUrl(null)
        if (!autoReplayRef.current) toast.success("Recording stopped. Save it to your media or download it below.")
      }
      
      mediaRecorderRef.current = mediaRecorder
      mediaRecorder.start(1000) // Collect data every second
      setIsRecording(true)
      if (!auto) toast.success("Recording started")
      return true
    } catch (err) {
      console.error("Recording error:", err)
      if (!auto) toast.error("Failed to start recording")
      return false
    }
  }

  // End of a stream the cloud couldn't record: stop the device recording and upload it as the stream's replay.
  const uploadDeviceReplay = async (sessionId: string) => {
    const recorder = mediaRecorderRef.current
    if (!recorder || recorder.state === "inactive") return
    const stopped = new Promise<void>((resolve) => recorder.addEventListener("stop", () => resolve(), { once: true }))
    recorder.stop()
    setIsRecording(false)
    await stopped
    const type = (recorder.mimeType || "video/webm").split(";")[0]
    const blob = new Blob(recordedChunksRef.current, { type })
    if (!blob.size) return
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener("beforeunload", guard)
    setReplayUpload(0)
    const t = toast.loading("Saving your replay: keep this tab open until it finishes.")
    try {
      const r = await uploadVideo(blob, { title: title || "MAJH stream", stream_id: sessionId }, setReplayUpload)
      toast.success("Replay saved. It will be on your stream's page in a minute or two.", { id: t })
      setSavedUrl(r.mediaUrl)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Couldn't save the replay."
      // The cloud recorder started after all: its replay is the one that counts. The device copy stays below to download.
      if (/already/i.test(msg)) toast.success("Your stream was recorded in the cloud after all; the replay is on its way.", { id: t })
      else toast.error(`${msg} Your recording is still below: save or download it before leaving.`, { id: t })
    } finally {
      window.removeEventListener("beforeunload", guard)
      setReplayUpload(null)
      autoReplayRef.current = false
    }
  }

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop()
      setIsRecording(false)
    }
  }

  // the recording cut to its first keepSeconds (trim the end, e.g. after falling asleep on stream)
  const keptRecording = (): Blob => {
    if (!recording) return new Blob()
    if (keepSeconds >= recording.chunks.length) return recording.blob
    return new Blob(recording.chunks.slice(0, Math.max(1, keepSeconds)), { type: recording.type })
  }

  const saveRecording = async () => {
    if (!recording) return
    setSaving(0)
    try {
      const r = await uploadVideo(keptRecording(), {
        title: title.trim() || `Studio recording ${new Date().toLocaleDateString()}`,
        description,
        media_type: "video",
        category: "stream",
        visibility: isPublic ? "public" : "unlisted",
        game_id: gameId || null,
      }, setSaving)
      setSavedUrl(r.mediaUrl)
      toast.success("Saved to your media. It will be ready to watch in a minute or two.")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the recording.")
    } finally {
      setSaving(null)
    }
  }

  const downloadRecording = () => {
    if (!recording) return
    const a = document.createElement("a")
    const kept = keptRecording()
    a.href = kept === recording.blob ? recording.url : URL.createObjectURL(kept)
    a.download = `majh-recording-${Date.now()}.${recording.ext}`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  // Clip the last 30 seconds of this live stream into the media library (needs the stream to be recording)
  const clipNow = async () => {
    if (!session) return
    setClipping(true)
    try {
      const res = await fetch("/api/studio/clip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ streamId: session.id, title: `${title || "Stream"} clip`, durationSeconds: 30 }),
      })
      const r = await res.json()
      if (!r.ok) toast.error(r.error || "Couldn't make the clip.")
      else toast.success(`Clipped the last ${r.seconds} seconds. It's processing.`, {
        action: { label: "Open", onClick: () => window.open(r.mediaUrl, "_blank") },
      })
    } catch {
      toast.error("Couldn't make the clip. Try again.")
    } finally {
      setClipping(false)
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Stream Setup
  // ─────────────────────────────────────────────────────────────────────────────

  const setupStream = async () => {
    setIsSettingUp(true)

    try {
      if (streamSource === "screen" || streamSource === "both") {
        await startScreenCapture()
      }
      
      if (streamSource === "camera" || streamSource === "both") {
        await startCameraCapture()
      }
    } catch (err) {
      console.error("Setup error:", err)
    }

    setIsSettingUp(false)
  }

  const stopStream = () => {
    stopScreenCapture()
    stopCameraCapture()
    setCombinedStream(null)
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Session Management
  // ─────────────────────────────────────────────────────────────────────────────

  const createSession = async () => {
    if (!title.trim()) {
      toast.error("Please enter a stream title")
      return
    }

    try {
      const res = await fetch("/api/studio/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          title,
          description,
          game_id: gameId || null,
          is_public: isPublic,
          allow_chat: allowChat,
          allow_clips: allowClips,
        }),
      })

      const result = await res.json()
      if (result.error) {
        toast.error(result.error)
        return
      }

      toast.success("Stream session created!")
      mutateSession()
    } catch (err) {
      console.error("Error creating session:", err)
      toast.error("Failed to create stream session. Please try again.")
    }
  }

  const goLive = async () => {
    if (!screenStream && !cameraStream) {
      toast.error("Set up your screen or camera first, then go live.")
      return
    }
    let currentSession = session
    
    // Create session if needed
    if (!currentSession) {
      try {
        const res = await fetch("/api/studio/session", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title || "MAJH Studio Stream",
            description,
            is_public: isPublic,
            game_id: gameId || null,
            allow_chat: allowChat,
            allow_clips: allowClips,
          }),
        })
        const result = await res.json()
        if (result.error || !result.session) {
          toast.error(result.error || "Failed to create session")
          return
        }
        currentSession = result.session
        mutateSession()
      } catch (err) {
        console.error("Error creating session:", err)
        toast.error("Failed to create stream session")
        return
      }
    }

    if (!currentSession) return

    // Connect to the video room first: the stream is only marked live once viewers can see it.
    const failure = await publisher.start(currentSession.id)
    if (failure) {
      toast.error(failure)
      return
    }

    // Now start the stream
    try {
      const res = await fetch("/api/studio/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          sessionId: currentSession.id,
        }),
      })

      const result = await res.json()
      if (result.error) {
        await publisher.stop()
        toast.error(result.error)
        return
      }

      toast.success("You are now LIVE!")
      if (result.recording?.recording) {
        toast.info("Recording: the replay will be on your watch page when you end.")
      } else {
        // The cloud recorder can't take this stream (switched off, out of minutes, or every recorder busy): record on
        // this device instead and upload it as the replay at End, so a stream is never lost.
        if (!isRecording && startRecording(true)) {
          autoReplayRef.current = true
          toast.info("Recording on this device: the replay uploads when you end the stream.")
        } else if (result.recording?.reason) {
          toast.warning(`Not recording: ${result.recording.reason}`)
        }
      }
      setIsLive(true)
      mutateSession()
    } catch (err) {
      await publisher.stop()
      console.error("Error going live:", err)
      toast.error("Failed to start stream. Please try again.")
    }
  }

  const endLive = async () => {
    if (!session) return

    try {
      const res = await fetch("/api/studio/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "end",
          sessionId: session.id,
        }),
      })

      const result = await res.json()
      if (result.error) {
        toast.error(result.error)
        return
      }

      await publisher.stop()
      toast.success("Stream ended")
      setIsLive(false)
      if (autoReplayRef.current) await uploadDeviceReplay(session.id)
      stopStream()
      mutateSession()
    } catch (err) {
      console.error("Error ending stream:", err)
      toast.error("Failed to end stream. Please try again.")
    }
  }

  const copyStreamLink = () => {
    if (session) {
      navigator.clipboard.writeText(watchUrl("studio", session.id))
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2000)
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Render
  // ────────────────���──────��─────────────────────────────────────────────────────

  const hasAnyStream = screenStream || cameraStream

  if (pip && isLive && session) {
    return (
      <div className="fixed inset-0 z-[200] space-y-2 overflow-hidden bg-background p-2 text-xs">
        <div className="flex items-center gap-2">
          <Badge variant="destructive" className="animate-pulse"><CircleDot className="mr-1 h-3 w-3" />LIVE</Badge>
          <StudioViewerBadge sessionId={session.id} />
        </div>
        <StudioChatFeed sessionId={session.id} compact />
        <StillThereGuard sessionId={session.id} onEnd={endLive} />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      {isLive && session && <StillThereGuard sessionId={session.id} onEnd={endLive} />}
      {replayUpload !== null && (
        <div className="sticky top-0 z-[60] bg-amber-500/15 px-4 py-2 text-center text-sm">
          Saving your replay ({replayUpload}%). Keep this tab open until it finishes.
        </div>
      )}
      <div className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto flex flex-wrap items-center justify-between gap-2 px-2 py-3 sm:px-4">
          <div className="flex items-center gap-4">
            <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
              Dashboard
            </Link>
            <span className="text-muted-foreground">/</span>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Radio className="h-5 w-5 text-primary" />
              MAJH Studio
            </h1>
            {isLive && (
              <Badge variant="destructive" className="animate-pulse">
                <CircleDot className="h-3 w-3 mr-1" />
                LIVE
              </Badge>
            )}
            {isLive && publisher.state === "live" && session && <StudioViewerBadge sessionId={session.id} />}
            {isLive && publisher.state === "reconnecting" && (
              <Badge variant="secondary">Reconnecting…</Badge>
            )}
            {isLive && (publisher.state === "idle" || publisher.state === "error") && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  if (!session) return
                  const failure = await publisher.start(session.id)
                  if (failure) toast.error(failure)
                }}
              >
                Reconnect video
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            {session && (
              <Button variant="outline" size="sm" onClick={copyStreamLink}>
                {copiedLink ? <Check className="h-4 w-4 mr-2" /> : <Copy className="h-4 w-4 mr-2" />}
                {copiedLink ? "Copied!" : "Copy Link"}
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link href="/live">
                <ExternalLink className="h-4 w-4 mr-2" />
                View Live Hub
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-0 py-4 sm:px-4 sm:py-6">
        <div className="grid gap-6 lg:grid-cols-[1fr,380px]">
          {/* Main Preview Area */}
          <div className="space-y-4">
            {/* Preview */}
            <Card className="overflow-hidden">
              <div className="aspect-video bg-black relative">
                {/* Screen Share */}
                {screenStream && (
                  <video
                    ref={screenVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={cn(
                      "absolute inset-0 w-full h-full object-contain",
                      layoutType === "side_by_side" ? "w-1/2" : "w-full"
                    )}
                  />
                )}

                {/* Camera (PiP) */}
                {cameraStream && isCameraEnabled && layoutType === "picture_in_picture" && (
                  <div
                    className={cn(
                      "absolute z-10 rounded-lg overflow-hidden border-2 border-primary shadow-lg",
                      cameraPosition === "top_left" && "top-4 left-4",
                      cameraPosition === "top_right" && "top-4 right-4",
                      cameraPosition === "bottom_left" && "bottom-4 left-4",
                      cameraPosition === "bottom_right" && "bottom-4 right-4"
                    )}
                    style={{ width: `${cameraSize}%`, aspectRatio: "16/9" }}
                  >
                    <video
                      ref={cameraVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                {/* Camera Fullscreen */}
                {cameraStream && !screenStream && (
                  <video
                    ref={cameraVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )}

                {/* Overlay */}
                {showOverlay && isLive && (
                  <div className="absolute top-4 left-4 flex items-center gap-2">
                    <Badge variant="destructive" className="font-bold">
                      <CircleDot className="h-3 w-3 mr-1 animate-pulse" />
                      LIVE
                    </Badge>
                    <Badge variant="secondary">
                      <Users className="h-3 w-3 mr-1" />
                      {(session as any)?.viewer_count || session?.total_views || 0}
                    </Badge>
                  </div>
                )}

                {/* No Stream State */}
                {!hasAnyStream && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground">
                    <Video className="h-16 w-16 mb-4 opacity-30" />
                    <p className="text-lg">No video source</p>
                    <p className="text-sm">Select a source and click Start Preview</p>
                  </div>
                )}
              </div>
            </Card>

            {/* Media Controls */}
            <Card>
              <CardContent className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {screenShareOk ? (
                      <Button
                        variant={screenStream ? "default" : "outline"}
                        size="sm"
                        onClick={screenStream ? stopScreenCapture : startScreenCapture}
                      >
                        <Monitor className="h-4 w-4 mr-2" />
                        {screenStream ? "Stop Screen" : "Share Screen"}
                      </Button>
                    ) : null}
                    <Button
                      variant={cameraStream ? "default" : "outline"}
                      size="sm"
                      onClick={cameraStream ? stopCameraCapture : () => void startCameraCapture()}
                    >
                      <Camera className="h-4 w-4 mr-2" />
                      {cameraStream ? "Stop Camera" : "Start Camera"}
                    </Button>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggleMic}
                      disabled={!cameraStream && !screenStream}
                    >
                      {isMicEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4 text-destructive" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={toggleCamera}
                      disabled={!cameraStream}
                    >
                      {isCameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4 text-destructive" />}
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Record Button */}
                    {!isRecording ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => startRecording()}
                        disabled={!hasAnyStream}
                      >
                        <CircleDot className="h-4 w-4 mr-2 text-destructive" />
                        Record
                      </Button>
                    ) : (
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={stopRecording}
                        className="animate-pulse"
                      >
                        <StopCircle className="h-4 w-4 mr-2" />
                        Stop Recording
                      </Button>
                    )}
                    
                    
                    {!isLive ? (
                      <Button
                        variant="destructive"
                        onClick={goLive}
                        disabled={!hasAnyStream || !title.trim()}
                      >
                        <Radio className="h-4 w-4 mr-2" />
                        Go Live
                      </Button>
                    ) : (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="destructive">
                            <StopCircle className="h-4 w-4 mr-2" />
                            End Stream
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>End your stream?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This will end your live stream and disconnect all viewers.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={endLive}>End Stream</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
                <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-[1fr,1fr,auto]">
                  <label className="space-y-1">
                    <span className="block text-xs text-muted-foreground">Camera</span>
                    <Select value={cameraId ?? "auto"} onValueChange={(v) => chooseCamera(v === "auto" ? null : v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">{facing === "front" ? "Front camera (default)" : "Back camera"}</SelectItem>
                        {phone.status !== "off" && (
                          <SelectItem value="phone" disabled={!phone.phoneTrack}>
                            {phone.phoneTrack ? "Phone camera (connected)" : "Phone camera (waiting for the phone)"}
                          </SelectItem>
                        )}
                        {cameras.map((c) => (
                          <SelectItem key={c.deviceId} value={c.deviceId}>{c.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-muted-foreground">Microphone</span>
                    <Select value={micId ?? "auto"} onValueChange={(v) => chooseMic(v === "auto" ? null : v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Default microphone</SelectItem>
                        {phone.phoneAudio && <SelectItem value="phone">Phone microphone</SelectItem>}
                        {mics.map((m) => (
                          <SelectItem key={m.deviceId} value={m.deviceId}>{m.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <div className="flex items-end">
                    <Button variant="outline" size="sm" onClick={flipCamera} title="Switch between front and back camera">
                      <RefreshCw className="h-4 w-4 mr-2" />
                      {facing === "front" ? "Use back camera" : "Use front camera"}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground sm:col-span-3">
                    USB and wireless webcams (Continuity Camera, Bluetooth or Wi-Fi webcams, a phone webcam app, OBS Virtual Camera)
                    appear here as soon as your device sees them. Switching while live swaps the camera without ending the stream.
                    {!screenShareOk && " This browser can't share its screen, so the Studio uses your camera."}
                  </p>
                </div>
                <div className="mt-4 rounded-lg border p-3">
                  {phone.status === "off" || phone.status === "error" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button size="sm" variant="outline" onClick={() => void phone.connect()}>
                        <Smartphone className="h-4 w-4 mr-2" />Use my phone as a camera
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        Scan a code with your phone: its camera shows up here, no app needed. Good for a top-down view of a board or table.
                      </span>
                      {phone.error && <span className="w-full text-xs text-destructive">{phone.error}</span>}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start gap-4">
                      {phone.qr && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={phone.qr} alt="QR code: open this on your phone" className="h-32 w-32 rounded bg-white p-1" />
                      )}
                      <div className="min-w-0 flex-1 space-y-2 text-sm">
                        <p className="font-medium">
                          {phone.status === "connected" ? "Phone connected." : "Scan with your phone's camera, then tap Start camera on the phone."}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {phone.status === "connected"
                            ? cameraId === "phone"
                              ? "You're using the phone as your camera. Switch back any time in the Camera list."
                              : "Choose \"Phone camera\" in the Camera list to use it."
                            : "The link works for 12 hours and only for this Studio. Making a new one turns this one off."}
                        </p>
                        {phone.link && (
                          <div className="flex gap-2">
                            <Input readOnly value={phone.link.url} className="h-8 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(phone.link!.url); toast.success("Link copied") }}>Copy</Button>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {phone.status === "connected" && cameraId !== "phone" && (
                            <Button size="sm" onClick={() => { setCameraId("phone"); void startCameraCapture({ cameraId: "phone" }) }}>Use phone camera</Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => {
                            if (cameraId === "phone" || micId === "phone") chooseCamera(null)
                            void phone.disconnect()
                          }}>Turn off phone link</Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                {!screenShareOk && nativeApp && (
                  <div className="mt-4 rounded-lg border border-primary/40 bg-primary/5 p-3">
                    <p className="text-sm font-medium">Share this phone&apos;s screen</p>
                    {isLive && session?.livekit_room_name ? (
                      <div className="mt-2 space-y-2">
                        <NativeScreenShare roomName={session.livekit_room_name} />
                        {/* the Studio's own preview shows this phone's camera; this shows the stream as viewers get it */}
                        <Button size="sm" variant="outline" onClick={() => setViewerPreview((v) => !v)}>
                          {viewerPreview ? "Hide what viewers see" : "Show what viewers see"}
                        </Button>
                        {viewerPreview && (
                          <div className="overflow-hidden rounded-md border">
                            <StreamViewer sessionId={session.id} />
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">Go live first, then share your screen: your game appears on your stream and in its recording.</p>
                    )}
                  </div>
                )}
                {!screenShareOk && !nativeApp && (
                  <div className="mt-4 rounded-lg border p-3">
                    <button type="button" className="flex w-full items-center justify-between text-left" onClick={() => setShowGameStream((v) => !v)}>
                      <span>
                        <span className="block text-sm font-medium">Stream a game you&apos;re playing on this device</span>
                        <span className="block text-xs text-muted-foreground">This browser can&apos;t record the screen; a screen-broadcast app sends it to MAJH instead.</span>
                      </span>
                      <span className="text-xs font-medium text-primary">{showGameStream ? "Hide" : "Show me"}</span>
                    </button>
                    {showGameStream && <div className="mt-3"><PhoneGameStream /></div>}
                  </div>
                )}
                {recording && (
                  <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                    <span className="text-sm font-medium">
                      Your recording ({(keptRecording().size / (1024 * 1024)).toFixed(1)} MB)
                    </span>
                    {recording.chunks.length > 10 && !savedUrl && (
                      <div className="w-full space-y-1">
                        <Label htmlFor="keep-seconds" className="text-xs">
                          Keep the first {fmtClock(keepSeconds)} of {fmtClock(recording.chunks.length)}
                          {keepSeconds < recording.chunks.length && " (the rest is cut)"}
                        </Label>
                        <input
                          id="keep-seconds"
                          type="range"
                          min={1}
                          max={recording.chunks.length}
                          value={keepSeconds}
                          onChange={(e) => setKeepSeconds(Number(e.target.value))}
                          className="w-full accent-primary"
                        />
                        <p className="text-xs text-muted-foreground">Cut the end off (a long break, or you fell asleep live) before saving or downloading: only what you keep is uploaded.</p>
                      </div>
                    )}
                    {savedUrl ? (
                      <Link href={savedUrl} className="text-sm font-medium text-primary underline">Saved: open it</Link>
                    ) : (
                      <Button size="sm" onClick={saveRecording} disabled={saving !== null}>
                        {saving !== null ? `Uploading ${saving}%` : "Save to my media"}
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={downloadRecording}>Download</Button>
                    <span className="text-xs text-muted-foreground">
                      Saved recordings get views, likes, comments and shares like any MAJH video. Going live also records the stream for you.
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Layout Controls */}
            {screenStream && cameraStream && (
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Layers className="h-4 w-4" />
                    Layout Settings
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-4">
                    <Label className="text-sm w-24">Layout</Label>
                    <div className="flex gap-2">
                      <Button
                        variant={layoutType === "fullscreen" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setLayoutType("fullscreen")}
                      >
                        <Maximize className="h-4 w-4 mr-1" />
                        Full
                      </Button>
                      <Button
                        variant={layoutType === "picture_in_picture" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setLayoutType("picture_in_picture")}
                      >
                        <Square className="h-4 w-4 mr-1" />
                        PiP
                      </Button>
                      <Button
                        variant={layoutType === "side_by_side" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setLayoutType("side_by_side")}
                      >
                        <LayoutGrid className="h-4 w-4 mr-1" />
                        Side
                      </Button>
                    </div>
                  </div>

                  {layoutType === "picture_in_picture" && (
                    <>
                      <div className="flex items-center gap-4">
                        <Label className="text-sm w-24">Position</Label>
                        <div className="flex gap-2">
                          {(["top_left", "top_right", "bottom_left", "bottom_right"] as const).map((pos) => (
                            <Button
                              key={pos}
                              variant={cameraPosition === pos ? "default" : "outline"}
                              size="sm"
                              onClick={() => setCameraPosition(pos)}
                            >
                              {pos.replace("_", " ")}
                            </Button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        <Label className="text-sm w-24">Size</Label>
                        <Slider
                          value={[cameraSize]}
                          onValueChange={(v) => setCameraSize(v[0])}
                          min={10}
                          max={50}
                          step={5}
                          className="flex-1"
                        />
                        <span className="text-sm text-muted-foreground w-12">{cameraSize}%</span>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {/* Stream Info */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Stream Settings</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="title">Title *</Label>
                  <Input
                    id="title"
                    placeholder="e.g., Friday Night Modern"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={isLive}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea
                    id="description"
                    placeholder="What are you streaming today?"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={isLive}
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Game</Label>
                  <Select value={gameId || "none"} onValueChange={(val) => setGameId(val === "none" ? "" : val)} disabled={isLive}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a game" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No specific game</SelectItem>
                      {games.map((game: any) => (
                        <SelectItem key={game.id} value={game.id}>
                          {game.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            {/* Stream Options */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Options</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {isPublic ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                    <span className="text-sm">Public Stream</span>
                  </div>
                  <Switch
                    checked={isPublic}
                    onCheckedChange={setIsPublic}
                    disabled={isLive}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4" />
                    <span className="text-sm">Allow Chat</span>
                  </div>
                  <Switch
                    checked={allowChat}
                    onCheckedChange={setAllowChat}
                    disabled={isLive}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Scissors className="h-4 w-4" />
                    <span className="text-sm">Allow Clips</span>
                  </div>
                  <Switch
                    checked={allowClips}
                    onCheckedChange={setAllowClips}
                    disabled={isLive}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4" />
                    <span className="text-sm">Show Overlay</span>
                  </div>
                  <Switch
                    checked={showOverlay}
                    onCheckedChange={setShowOverlay}
                  />
                </div>
              </CardContent>
            </Card>

            {isLive && session && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Viewer chat</CardTitle></CardHeader>
                <CardContent><StudioChatFeed sessionId={session.id} /></CardContent>
              </Card>
            )}

            {/* Quick Actions */}
            {isLive && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Quick Actions</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <Button variant="outline" className="w-full justify-start" asChild>
                    <Link href="/dashboard/stream/tools">
                      <Layers className="h-4 w-4 mr-2" />
                      OBS Overlays
                    </Link>
                  </Button>
                  <Button variant="outline" className="w-full justify-start" onClick={clipNow} disabled={clipping || !allowClips}>
                    <Scissors className="h-4 w-4 mr-2" />
                    {clipping ? "Clipping…" : "Clip the last 30 seconds"}
                  </Button>
                  <Button variant="ghost" className="w-full justify-start" asChild>
                    <Link href="/dashboard/creator/clips">My clips</Link>
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Info Box */}
            {!hasAnyStream && (
              <Card className="border-primary/50 bg-primary/5">
                <CardContent className="py-4">
                  <div className="flex gap-3">
                    <AlertTriangle className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-medium">Getting Started</p>
                      <p className="text-muted-foreground mt-1">
                        1. Click Share Screen to capture your game
                      </p>
                      <p className="text-muted-foreground">
                        2. Optionally add your camera
                      </p>
                      <p className="text-muted-foreground">
                        3. Fill in your stream details
                      </p>
                      <p className="text-muted-foreground">
                        4. Click Go Live when ready!
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function MajhStudioPage() {
  return (
    <ErrorBoundary FallbackComponent={StudioErrorFallback}>
      <MajhStudioContent />
    </ErrorBoundary>
  )
}
