"use client"

import { useEffect, useRef, useState } from "react"
import { RoomEvent, Track, type Participant } from "livekit-client"
import { useParticipants, useRoomContext, useTracks } from "@livekit/components-react"
import { Circle, Download, Loader2, Square, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { RECORDER_OPTIONS, recorderMimeType, uploadVideo } from "@/lib/media/upload-video"

/*
  "Record this match" (founder 2026-12-27). Recorded in the player's own browser: the room's panels (each player's game screen,
  their camera in the corner, or the camera alone) are drawn onto one 1280x720 picture with everyone's sound mixed in, and
  MediaRecorder keeps it in the page. Uses no LiveKit recording minutes and no server. Everyone in the room sees that it is
  being recorded (a data message every 10 seconds, topic majh-rec). At the end the player saves it to their media library
  (private by default), downloads it, or throws it away. Drawing is timed by a Web Worker so it keeps going if the tab is behind.
*/

const W = 1280, H = 720, FPS = 30
const MAX_MINUTES = 90
const TOPIC = "majh-rec"

type Rec = { recorder: MediaRecorder; chunks: Blob[]; started: number; mime: string; stop: () => void }

const fit = (sw: number, sh: number, w: number, h: number, cover: boolean) => {
  const s = cover ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh)
  return { w: sw * s, h: sh * s, x: (w - sw * s) / 2, y: (h - sh * s) / 2 }
}
const baseIdentity = (id: string) => id.split("#")[0]

export function MatchRecorder({ title }: { title: string }) {
  const room = useRoomContext()
  const participants = useParticipants()
  const screens = useTracks([{ source: Track.Source.ScreenShare, withPlaceholder: false }], { onlySubscribed: true })
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: false }], { onlySubscribed: true })
  const audios = useTracks([{ source: Track.Source.Microphone, withPlaceholder: false }, { source: Track.Source.ScreenShareAudio, withPlaceholder: false }], { onlySubscribed: true })

  const [supported, setSupported] = useState(false)
  const [rec, setRec] = useState<Rec | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [done, setDone] = useState<{ blob: Blob; mime: string; seconds: number } | null>(null)
  const [name, setName] = useState(title)
  const [visibility, setVisibility] = useState<"private" | "unlisted" | "public">("private")
  const [upload, setUpload] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [others, setOthers] = useState<Record<string, number>>({})

  // what the drawing loop reads each frame (kept in a ref so the loop never restarts)
  const scene = useRef<{ panels: Array<{ label: string; main?: MediaStreamTrack; mainCover: boolean; pip?: MediaStreamTrack }> }>({ panels: [] })
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const holder = useRef<HTMLDivElement>(null)
  const audio = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; sources: Map<string, MediaStreamAudioSourceNode> } | null>(null)

  useEffect(() => { setSupported(typeof MediaRecorder !== "undefined" && !!recorderMimeType() && typeof HTMLCanvasElement.prototype.captureStream === "function") }, [])

  // keep the scene in step with who is in the room
  useEffect(() => {
    const people = participants.filter((p) => p.permissions?.canPublish !== false && !p.identity.includes("#"))
      .sort((a, b) => (a.isLocal === b.isLocal ? a.identity.localeCompare(b.identity) : a.isLocal ? -1 : 1)).slice(0, 4)
    const track = (refs: typeof screens, p: Participant, exact: boolean) =>
      refs.find((t) => (exact ? t.participant.identity === p.identity : baseIdentity(t.participant.identity) === p.identity))?.publication?.track?.mediaStreamTrack
    scene.current.panels = people.map((p) => {
      const screen = track(screens, p, true) ?? track(screens, p, false)
      const cam = track(cams, p, true)
      return { label: p.isLocal ? (p.name || "You") : (p.name || "Player"), main: screen ?? cam, mainCover: !screen, pip: screen && cam ? cam : undefined }
    })
  }, [participants, screens, cams])

  // keep every audio track mixed in while recording
  useEffect(() => {
    const a = audio.current
    if (!a) return
    const live = new Set<string>()
    for (const t of audios) {
      const mst = t.publication?.track?.mediaStreamTrack
      if (!mst) continue
      live.add(mst.id)
      if (!a.sources.has(mst.id)) {
        const src = a.ctx.createMediaStreamSource(new MediaStream([mst]))
        src.connect(a.dest)
        a.sources.set(mst.id, src)
      }
    }
    for (const [id, src] of a.sources) if (!live.has(id)) { src.disconnect(); a.sources.delete(id) }
  }, [audios, rec])

  // who else is recording (they tell the room every 10 s)
  useEffect(() => {
    const onData = (payload: Uint8Array, p?: Participant, _k?: unknown, topic?: string) => {
      if (topic !== TOPIC || !p) return
      try {
        const m = JSON.parse(new TextDecoder().decode(payload)) as { on: boolean; by: string }
        setOthers((o) => { const n = { ...o }; if (m.on) n[m.by] = Date.now(); else delete n[m.by]; return n })
      } catch { /* not ours */ }
    }
    room.on(RoomEvent.DataReceived, onData)
    const t = setInterval(() => setOthers((o) => Object.fromEntries(Object.entries(o).filter(([, at]) => Date.now() - at < 25_000))), 5000)
    return () => { room.off(RoomEvent.DataReceived, onData); clearInterval(t) }
  }, [room])

  function tell(on: boolean) {
    const me = room.localParticipant
    void me.publishData(new Uint8Array(new TextEncoder().encode(JSON.stringify({ on, by: me.name || "A player" }))), { reliable: true, topic: TOPIC }).catch(() => undefined)
  }

  function videoFor(track: MediaStreamTrack): HTMLVideoElement {
    let v = videos.current.get(track.id)
    if (!v) {
      v = document.createElement("video")
      v.muted = true; v.playsInline = true; v.autoplay = true
      v.srcObject = new MediaStream([track])
      holder.current?.appendChild(v)
      void v.play().catch(() => undefined)
      videos.current.set(track.id, v)
    }
    return v
  }

  function start() {
    setNote(null); setDone(null)
    const mime = recorderMimeType()
    if (!mime) return
    const canvas = document.createElement("canvas")
    canvas.width = W; canvas.height = H
    const g = canvas.getContext("2d")!
    const ctx = new AudioContext()
    const dest = ctx.createMediaStreamDestination()
    // a silent source keeps the sound track flowing: with no mic on in the room, Chrome's recorder would wait and record nothing
    const silence = ctx.createConstantSource(), mute = ctx.createGain()
    mute.gain.value = 0
    silence.connect(mute).connect(dest)
    silence.start()
    void ctx.resume()
    audio.current = { ctx, dest, sources: new Map() }

    const draw = () => {
      g.fillStyle = "#000"; g.fillRect(0, 0, W, H)
      const panels = scene.current.panels
      const n = Math.max(1, panels.length)
      const cols = n === 1 ? 1 : 2, rows = n > 2 ? 2 : 1
      const pw = W / cols, ph = rows === 1 && n === 2 ? (W / 2) * 9 / 16 : H / rows
      const top = rows === 1 && n === 2 ? (H - ph) / 2 : 0
      panels.forEach((p, i) => {
        const x = (i % cols) * pw, y = top + Math.floor(i / cols) * ph
        g.save(); g.beginPath(); g.rect(x, y, pw, ph); g.clip()
        if (p.main) {
          const v = videoFor(p.main)
          if (v.videoWidth) { const f = fit(v.videoWidth, v.videoHeight, pw, ph, p.mainCover); g.drawImage(v, x + f.x, y + f.y, f.w, f.h) }
        } else {
          g.fillStyle = "#666"; g.font = "20px sans-serif"; g.textAlign = "center"; g.fillText("Camera off", x + pw / 2, y + ph / 2)
        }
        if (p.pip) {
          const v = videoFor(p.pip)
          if (v.videoWidth) {
            const bw = pw / 4, bh = bw * 9 / 16, bx = x + pw - bw - 12, by = y + ph - bh - 12
            const f = fit(v.videoWidth, v.videoHeight, bw, bh, true)
            g.save(); g.beginPath(); g.rect(bx, by, bw, bh); g.clip(); g.drawImage(v, bx + f.x, by + f.y, f.w, f.h); g.restore()
            g.strokeStyle = "rgba(255,255,255,.4)"; g.strokeRect(bx, by, bw, bh)
          }
        }
        g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(x + 8, y + 8, Math.min(pw - 16, 14 + p.label.length * 11), 30)
        g.fillStyle = "#fff"; g.font = "bold 18px sans-serif"; g.textAlign = "left"; g.fillText(p.label, x + 15, y + 29)
        g.restore()
      })
      g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(W - 150, H - 34, 142, 26)
      g.fillStyle = "#fff"; g.font = "14px sans-serif"; g.textAlign = "right"; g.fillText("majhevents.com", W - 16, H - 16)
    }
    // a worker's timer isn't slowed down when the tab is behind another window
    const worker = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.round(1000 / FPS)})`], { type: "text/javascript" })))
    worker.onmessage = draw
    draw()

    const stream = new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...dest.stream.getAudioTracks()])
    const recorder = new MediaRecorder(stream, { mimeType: mime, ...RECORDER_OPTIONS })
    const chunks: Blob[] = []
    const started = Date.now()
    const ping = setInterval(() => tell(true), 10_000)
    const tick = setInterval(() => {
      const s = Math.round((Date.now() - started) / 1000)
      setElapsed(s)
      if (s >= MAX_MINUTES * 60) recorder.stop()
    }, 1000)
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    recorder.onstop = () => {
      worker.terminate(); clearInterval(ping); clearInterval(tick); tell(false)
      for (const v of videos.current.values()) { v.srcObject = null; v.remove() }
      videos.current.clear()
      for (const s of audio.current?.sources.values() ?? []) s.disconnect()
      void audio.current?.ctx.close(); audio.current = null
      stream.getTracks().forEach((t) => t.stop())
      setDone({ blob: new Blob(chunks, { type: mime.split(";")[0] }), mime, seconds: Math.round((Date.now() - started) / 1000) })
      setRec(null)
    }
    recorder.start(5000)
    tell(true)
    setElapsed(0)
    setRec({ recorder, chunks, started, mime, stop: () => recorder.state !== "inactive" && recorder.stop() })
  }

  // leaving the room or the page stops the recording cleanly
  useEffect(() => () => { if (rec && rec.recorder.state !== "inactive") rec.recorder.stop() }, [rec])

  async function save() {
    if (!done) return
    setNote(null); setUpload(0)
    try {
      const r = await uploadVideo(done.blob, { title: name.trim() || title, media_type: "full_match", visibility }, setUpload)
      setNote(`Saved. It's processing in your library and will play in a minute or two: ${r.mediaUrl}`)
      setDone(null)
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The upload didn't finish. Try again, or download it.")
    } finally { setUpload(null) }
  }

  function download() {
    if (!done) return
    const a = document.createElement("a")
    a.href = URL.createObjectURL(done.blob)
    a.download = `${(name.trim() || "match").replace(/[^\w -]+/g, "")}.${done.mime.includes("mp4") ? "mp4" : "webm"}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  }

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
  const otherNames = Object.keys(others).filter((n) => n !== (room.localParticipant.name || "A player"))

  return (
    <div className="border-t border-white/10 p-2 text-sm text-white">
      <div ref={holder} aria-hidden className="pointer-events-none fixed left-0 top-0 h-px w-px overflow-hidden opacity-0" />
      {otherNames.length > 0 && (
        <p className="mb-2 flex items-center gap-2 rounded bg-red-600/20 px-2 py-1 text-xs"><Circle className="h-3 w-3 fill-red-500 text-red-500" />{otherNames.join(", ")} {otherNames.length > 1 ? "are" : "is"} recording this match.</p>
      )}
      {!supported ? (
        <p className="text-xs text-white/60">This browser can&apos;t record the match. Use your device&apos;s screen recorder and upload it to your library.</p>
      ) : rec ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1 text-red-400"><Circle className="h-3 w-3 animate-pulse fill-red-500 text-red-500" />Recording {mmss(elapsed)}</span>
          <span className="text-xs text-white/60">Everyone in the room can see this. Stops by itself at {MAX_MINUTES} minutes.</span>
          <Button size="sm" variant="secondary" onClick={rec.stop}><Square className="mr-1 h-3 w-3" />Stop</Button>
        </div>
      ) : done ? (
        <div className="space-y-2">
          {done.blob.size < 1024 ? (
            <p className="text-amber-300">Nothing was captured in that recording. Try again; if it keeps happening, use your device&apos;s screen recorder.</p>
          ) : (
            <p>Recorded {mmss(done.seconds)} ({done.blob.size >= 1048576 ? `${(done.blob.size / 1048576).toFixed(1)} MB` : `${Math.round(done.blob.size / 1024)} KB`}). Save it to your library or download it.</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input className="h-8 min-w-48 flex-1 rounded border border-white/20 bg-black/40 px-2 text-sm" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} aria-label="Title" />
            <select className="h-8 rounded border border-white/20 bg-black/40 px-2 text-sm" value={visibility} onChange={(e) => setVisibility(e.target.value as typeof visibility)} aria-label="Who can see it">
              <option value="private">Only me</option><option value="unlisted">Anyone with the link</option><option value="public">Public</option>
            </select>
            <Button size="sm" disabled={upload != null || done.blob.size < 1024} onClick={save}>{upload != null ? <><Loader2 className="mr-1 h-3 w-3 animate-spin" />{upload}%</> : <><Upload className="mr-1 h-3 w-3" />Save to my library</>}</Button>
            <Button size="sm" variant="secondary" onClick={download}><Download className="mr-1 h-3 w-3" />Download</Button>
            <Button size="sm" variant="ghost" className="text-white/70" onClick={() => setDone(null)}>Discard</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={start}><Circle className="mr-1 h-3 w-3 fill-red-500 text-red-500" />Record this match</Button>
          <span className="text-xs text-white/60">Recorded on this device: everyone&apos;s video and sound, up to {MAX_MINUTES} minutes. The others see that you&apos;re recording.</span>
        </div>
      )}
      {note && <p className="mt-2 break-all text-xs">{note}</p>}
    </div>
  )
}
