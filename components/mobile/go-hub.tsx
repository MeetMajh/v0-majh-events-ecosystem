"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  ChevronDown, Clapperboard, DoorOpen, Download, Gamepad2, HelpCircle, Radio, Smartphone, Swords, Trophy, Tv, Upload, Users, Video,
} from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { PhoneGameStream } from "@/components/mobile/phone-game-stream"
import { nativeScreen } from "@/lib/native-screen"

/*
  The phone/tablet hub (/go, the + button). Three groups (Play, Stream, Post), each tile a real page:
    - "Back to your match" first, when the person is in a queue room, friends room or tournament room
    - "Stream a game on this device" opens in place: stream key + server for a screen-broadcasting app
    - "Install the app": the browser's install prompt where there is one (Android/desktop Chrome), else the steps for
      iPhone/iPad (Share, Add to Home Screen); hidden once installed
*/
type Tile = { href?: string; onClick?: () => void; icon: React.ElementType; title: string; text: string; accent?: boolean }

function TileCard({ t }: { t: Tile }) {
  const body = (
    <>
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", t.accent ? "bg-primary text-primary-foreground" : "bg-muted text-primary")}>
        <t.icon className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{t.title}</span>
        <span className="block text-xs text-muted-foreground">{t.text}</span>
      </span>
    </>
  )
  const cls = "flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left transition active:scale-[0.98] hover:border-primary/60"
  return t.href ? <Link href={t.href} className={cls}>{body}</Link> : <button type="button" onClick={t.onClick} className={cls}>{body}</button>
}

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

export function GoHub() {
  const supabase = useMemo(() => createClient(), [])
  const [rooms, setRooms] = useState<{ href: string; label: string }[]>([])
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [gameStream, setGameStream] = useState(false)
  const [install, setInstall] = useState<InstallEvent | null>(null)
  const [installed, setInstalled] = useState(false)
  const [ios, setIos] = useState(false)

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      setSignedIn(!!user)
      if (!user) return
      const [{ data: q }, { data: t }] = await Promise.all([supabase.rpc("my_queue_state"), supabase.rpc("my_tournament_rooms")])
      const out: { href: string; label: string }[] = []
      const roomId = (q as { room_id?: string | null } | null)?.room_id
      if (roomId) out.push({ href: `/play/room/${roomId}`, label: "Back to your match" })
      for (const r of (t as { room_id: string; tournament_name: string; round: number | null }[] | null) ?? []) {
        out.push({ href: `/play/room/${r.room_id}`, label: `${r.tournament_name}: round ${r.round ?? "?"} match` })
      }
      setRooms(out)
    })
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstall(e as InstallEvent)
    }
    window.addEventListener("beforeinstallprompt", onPrompt)
    window.addEventListener("appinstalled", () => setInstalled(true))
    return () => window.removeEventListener("beforeinstallprompt", onPrompt)
  }, [supabase])

  // inside the MAJH app the phone's own screen can be shared, and the app is already installed
  const [nativeApp, setNativeApp] = useState(false)
  useEffect(() => { setNativeApp(!!nativeScreen()) }, [])

  const play: Tile[] = [
    { href: "/play", icon: Swords, title: "Find a match", text: "Join the queue for your game; we ping you when someone's found", accent: true },
    { href: "/play/friend", icon: Video, title: "Play a friend on camera", text: "Private room with video, send a link" },
    { href: "/dashboard/player-controller", icon: Gamepad2, title: "My tournament", text: "Check in, pairings, match room, help" },
    { href: "/esports/tournaments", icon: Trophy, title: "Join a tournament", text: "Open events and how to enter" },
  ]
  const stream: Tile[] = [
    { href: "/dashboard/studio", icon: Radio, title: "Go live with this camera", text: "MAJH Studio: front or back camera, mic, go live", accent: true },
    nativeApp
      ? { href: "/dashboard/studio", icon: Smartphone, title: "Stream a game on this device", text: "In the Studio go live, then Share my screen: your game goes on your stream" }
      : { onClick: () => setGameStream((s) => !s), icon: Smartphone, title: "Stream a game on this device", text: "Your stream key for a screen-broadcast app" },
    { href: "/help#phone-as-camera", icon: Users, title: "Be the camera for my computer", text: "Open the Studio on the computer and scan its code" },
    { href: "/live", icon: Tv, title: "Watch live", text: "Streams, feature matches and replays" },
  ]
  const post: Tile[] = [
    { href: "/create", icon: Clapperboard, title: "Post a clip", text: "Record or pick a video, trim, post" },
    { href: "/dashboard/media/library", icon: Upload, title: "Add a VOD or clip", text: "Upload a file or paste a link" },
  ]

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <h1 className="text-2xl font-bold">What do you want to do?</h1>

      {rooms.length > 0 && (
        <div className="space-y-2">
          {rooms.map((r) => (
            <Link key={r.href} href={r.href} className="flex items-center justify-between rounded-2xl bg-primary p-4 font-semibold text-primary-foreground active:scale-[0.99]">
              <span className="flex items-center gap-2"><DoorOpen className="h-5 w-5" />{r.label}</span>
              <span className="text-sm">Open</span>
            </Link>
          ))}
        </div>
      )}

      {signedIn === false && (
        <div className="rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <Link href="/auth/sign-up?next=/go" className="font-semibold text-primary underline">Create a free account</Link> or{" "}
          <Link href="/auth/login?next=/go" className="font-semibold text-primary underline">sign in</Link> to play, stream and post.
        </div>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Play</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{play.map((t) => <TileCard key={t.title} t={t} />)}</div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Stream</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{stream.map((t) => <TileCard key={t.title} t={t} />)}</div>
        {gameStream && (
          <div className="rounded-2xl border border-primary/40 p-4">
            <div className="mb-2 flex items-center justify-between">
              <p className="font-semibold">Stream a game on this phone or tablet</p>
              <button type="button" onClick={() => setGameStream(false)} aria-label="Close"><ChevronDown className="h-4 w-4 rotate-180" /></button>
            </div>
            <PhoneGameStream />
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Post</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{post.map((t) => <TileCard key={t.title} t={t} />)}</div>
      </section>

      <section className="grid gap-2 sm:grid-cols-2">
        {!installed && !nativeApp && (
          install ? (
            <TileCard t={{ onClick: () => void install.prompt().then(() => setInstall(null)), icon: Download, title: "Install the MAJH app", text: "Full screen, on your home screen, with match alerts" }} />
          ) : (
            <div className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-primary"><Download className="h-5 w-5" /></span>
              <span className="text-xs text-muted-foreground">
                <span className="block text-sm font-semibold text-foreground">Install the MAJH app</span>
                {ios ? "In Safari tap Share, then Add to Home Screen." : "In your browser's menu choose Install app or Add to Home screen."}
              </span>
            </div>
          )
        )}
        <TileCard t={{ href: "/help", icon: HelpCircle, title: "Help and FAQ", text: "How to do anything on MAJH" }} />
      </section>
    </div>
  )
}
