"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { usePathname, useRouter } from "next/navigation"
import { PictureInPicture2, Check, Copy } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { recordText, type MatchRoom, type QueueState } from "@/lib/play/types"

/*
  The play companion: mounted once in the /play layout, so it keeps running while players move between
  the queue and the room (and while their game has the screen).

  - Gets attention when it matters: a match found (ready check), the opponent's result, and the
    result we still need. Tab title flashes, a short beep repeats during the ready check, and a system
    notification appears when the tab is hidden (permission asked when joining the queue).
  - Asks "How did it go?" the moment a player comes back to the tab during a match, and reminds them
    on a timer (12 min, or 35 for best-of-3) if they haven't reported.
  - Pop-out: a small always-on-top window (Document Picture-in-Picture, Chrome/Edge desktop) with the
    ready button, the opponent's ID and the result buttons, to sit over the game window. Games in
    exclusive full screen can hide it; borderless/windowed mode keeps it visible.
*/

type Phase = "idle" | "waiting" | "ready_check" | "playing" | "ended"

declare global {
  interface Window {
    documentPictureInPicture?: { requestWindow(opts?: { width?: number; height?: number }): Promise<Window>; window: Window | null }
  }
}

function beep(freq = 880, ms = 140) {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    gain.gain.value = 0.15
    osc.frequency.value = freq
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + ms / 1000)
    osc.onended = () => void ctx.close()
  } catch {
    /* no audio */
  }
}

function notify(title: string, body: string, tag: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return
  try {
    const n = new Notification(title, { body, tag, requireInteraction: tag.startsWith("ready") })
    n.onclick = () => {
      window.focus()
      n.close()
    }
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

export function PlayCompanion() {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [userId, setUserId] = useState<string | null>(null)
  const [qs, setQs] = useState<QueueState | null>(null)
  const [roomId, setRoomId] = useState<string | null>(null)
  const [room, setRoom] = useState<MatchRoom | null>(null)
  const [pip, setPip] = useState<Window | null>(null)
  const [askReport, setAskReport] = useState(false)
  const [copied, setCopied] = useState(false)
  const [, tick] = useState(0)
  const lastNotified = useRef<Record<string, number>>({})

  const refresh = useCallback(async () => {
    const { data } = await supabase.rpc("my_queue_state")
    const s = data as QueueState | null
    setQs(s)
    if (s?.room_id) setRoomId(s.room_id)
  }, [supabase])

  const loadRoom = useCallback(async (id: string) => {
    const { data, error } = await supabase.rpc("match_room", { p_room: id })
    if (!error) setRoom(data as MatchRoom)
  }, [supabase])

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [supabase])

  // Follow the room this page is showing too (e.g. after the match ended, for the rematch). Only when the page
  // changes: re-reading it on every render fought the rematch redirect below and looped (fixed 2026-12-16).
  const pathname = usePathname()
  useEffect(() => {
    const m = pathname?.match(/^\/play\/room\/([0-9a-f-]{36})/)
    if (m) setRoomId(m[1])
  }, [pathname])

  useEffect(() => {
    if (!userId) return
    void refresh()
    const ch = supabase
      .channel(`companion:queue:${userId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_entries", filter: `user_id=eq.${userId}` }, () => void refresh())
      .subscribe()
    const poll = setInterval(() => void refresh(), 10000)
    return () => {
      clearInterval(poll)
      void supabase.removeChannel(ch)
    }
  }, [supabase, userId, refresh])

  useEffect(() => {
    if (!roomId) return
    void loadRoom(roomId)
    const ch = supabase
      .channel(`companion:room:${roomId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "match_rooms", filter: `id=eq.${roomId}` }, () => void loadRoom(roomId))
      .on("postgres_changes", { event: "*", schema: "public", table: "match_room_players", filter: `room_id=eq.${roomId}` }, () => void loadRoom(roomId))
      .subscribe()
    const poll = setInterval(() => void loadRoom(roomId), 10000)
    return () => {
      clearInterval(poll)
      void supabase.removeChannel(ch)
    }
  }, [supabase, roomId, loadRoom])

  // A rematch opened: both players follow it, once, and only from the finished room's own page.
  const followed = useRef<Set<string>>(new Set())
  useEffect(() => {
    const next = room?.rematch_room_id
    if (!next || !room || followed.current.has(next)) return
    if (pathname !== `/play/room/${room.id}`) return
    followed.current.add(next)
    setRoomId(next)
    router.push(`/play/room/${next}`)
  }, [room, pathname, router])

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])

  const me = room?.players.find((p) => p.user_id === room.me)
  const opp = room?.players.find((p) => p.user_id !== room?.me)
  const phase: Phase =
    room && (room.status === "ready_check" || room.status === "playing")
      ? room.status
      : qs?.entry?.status === "waiting"
        ? "waiting"
        : room
          ? "ended"
          : "idle"
  const isFriend = room?.kind === "friend"
  // a friends room has no ready clock and nothing to answer until the friend has arrived
  const needsReady = phase === "ready_check" && !me?.ready && (!isFriend || (room?.players.length ?? 0) >= 2)
  const needsReport = phase === "playing" && !me?.reported
  const playingFor = room?.started_at ? (Date.now() - Date.parse(room.started_at)) / 1000 : 0
  const remindAfter = (room?.format_key ?? "").match(/bo3|ft3/) ? 35 * 60 : 12 * 60

  // Attention: title, sound, notifications.
  const savedTitle = useRef<string | null>(null)
  useEffect(() => {
    const once = (key: string, every: number, fn: () => void) => {
      const last = lastNotified.current[key] ?? 0
      if (Date.now() - last >= every) {
        lastNotified.current[key] = Date.now()
        fn()
      }
    }
    let alert: string | null = null
    let steady = false
    if (needsReady) {
      alert = isFriend ? "⚔ YOUR FRIEND IS HERE: READY UP" : "⚔ MATCH FOUND: READY UP"
      once(`beep:${room?.id}`, isFriend ? 15000 : 2500, () => beep(880))
      if (document.hidden) once(`ready:${room?.id}`, 60_000, () => isFriend
        ? notify(`${opp?.display_name ?? "Your friend"} joined your room`, "Turn your camera on and press Ready.", `ready:${room?.id}`)
        : notify("Match found: ready up!", `${room?.game.name}: you have 30 seconds.`, `ready:${room?.id}`))
      once(`vibrate:${room?.id}`, 5000, () => {
        try {
          navigator.vibrate?.(200)
        } catch {
          /* ignore */
        }
      })
    } else if (needsReport && opp?.reported) {
      alert = "● Your opponent reported"
      if (document.hidden) once(`opp:${room?.id}`, 10 * 60_000, () => notify("Your opponent reported", "Report your result to finish the match.", `opp:${room?.id}`))
    } else if (needsReport && playingFor > remindAfter) {
      alert = "(Report result) MAJH"
      steady = true
      if (document.hidden) once(`report:${room?.id}`, 10 * 60_000, () => notify("How did it go?", "Report your result on MAJH.", `report:${room?.id}`))
    } else if (phase === "ended" && opp?.rematch && !me?.rematch) {
      alert = "↻ Rematch?"
      if (document.hidden) once(`rematch:${room?.id}`, 10 * 60_000, () => notify(`${opp.display_name} wants a rematch`, "Open MAJH to accept.", `rematch:${room?.id}`))
    }
    if (alert) {
      if (savedTitle.current === null) savedTitle.current = document.title
      const flash = steady || Math.floor(Date.now() / 1000) % 2 === 0
      document.title = flash ? alert : savedTitle.current
    } else if (savedTitle.current !== null) {
      document.title = savedTitle.current
      savedTitle.current = null
    }
  })

  // Coming back from the game mid-match: ask for the result right away.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && needsReport && playingFor > 180) setAskReport(true)
    }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onVisible)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    }
  }, [needsReport, playingFor])
  useEffect(() => {
    if (!needsReport) setAskReport(false)
  }, [needsReport])

  async function act(fn: string, args: Record<string, unknown>) {
    await supabase.rpc(fn, args)
    if (roomId) await loadRoom(roomId)
    await refresh()
  }

  async function popOut() {
    if (!window.documentPictureInPicture) return
    const w = await window.documentPictureInPicture.requestWindow({ width: 320, height: 260 })
    // Bring the page's styles into the mini window.
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const css = Array.from(sheet.cssRules).map((r) => r.cssText).join("\n")
        const style = w.document.createElement("style")
        style.textContent = css
        w.document.head.appendChild(style)
      } catch {
        if (sheet.href) {
          const link = w.document.createElement("link")
          link.rel = "stylesheet"
          link.href = sheet.href
          w.document.head.appendChild(link)
        }
      }
    }
    w.document.documentElement.className = document.documentElement.className
    w.document.body.className = "bg-background text-foreground"
    w.document.title = "MAJH match"
    w.addEventListener("pagehide", () => setPip(null))
    setPip(w)
  }

  async function copyOpp() {
    if (!opp?.handle) return
    await navigator.clipboard.writeText(opp.handle).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  if (!userId) return null
  const canPop = typeof window !== "undefined" && "documentPictureInPicture" in window
  const secondsLeft = room?.ready_deadline ? Math.max(0, Math.ceil((Date.parse(room.ready_deadline) - Date.now()) / 1000)) : 0
  const waitedFor = qs?.entry?.created_at ? Math.floor((Date.now() - Date.parse(qs.entry.created_at)) / 1000) : 0

  const mini = (
    <div className="flex h-full flex-col gap-2 p-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-semibold">MAJH · {room?.game.name ?? qs?.entry?.game.name ?? "Play"}</span>
        {room?.h2h && room.h2h.played > 0 && phase !== "waiting" && (
          <span className="text-xs text-muted-foreground">vs {opp?.display_name}: {recordText(room.h2h)}</span>
        )}
      </div>
      {phase === "waiting" && (
        <p className="text-muted-foreground">
          Looking for an opponent… {Math.floor(waitedFor / 60)}:{String(waitedFor % 60).padStart(2, "0")}
        </p>
      )}
      {phase === "ready_check" && (
        <>
          <p className="font-semibold">
            {isFriend ? ((room?.players.length ?? 0) < 2 ? "Waiting for your friend…" : "Your friend is here") : `Match found! ${secondsLeft}s`}
          </p>
          <Button onClick={() => room && act("room_ready", { p_room: room.id })} disabled={me?.ready}>
            {me?.ready ? "Waiting for opponent…" : "Ready"}
          </Button>
        </>
      )}
      {phase === "playing" && (
        <>
          {!isFriend && <div className="flex items-center gap-2">
            <span className="truncate font-mono">{opp?.handle}</span>
            <Button size="sm" variant="outline" onClick={copyOpp}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </div>}
          <p className="text-xs text-muted-foreground">
            {me?.reported ? `You reported ${me.report}.` : opp?.reported ? "Your opponent reported. Your turn:" : "Done? Report:"}
          </p>
          <div className="flex gap-1">
            {(["win", "loss", "draw"] as const).map((r) => (
              <Button key={r} size="sm" variant={me?.report === r ? "default" : "outline"} onClick={() => room && act("room_report", { p_room: room.id, p_result: r })}>
                {r === "win" ? "I won" : r === "loss" ? "I lost" : "Draw"}
              </Button>
            ))}
          </div>
        </>
      )}
      {phase === "ended" && room && (
        <>
          <p className="font-semibold">
            {room.status === "completed"
              ? room.is_draw
                ? "Draw. GG!"
                : `${room.players.find((p) => p.user_id === room.winner_id)?.display_name ?? "Player"} won. GG!`
              : "Match over."}
          </p>
          {room.started_at && (
            <Button size="sm" variant={opp?.rematch ? "default" : "outline"} onClick={() => act("room_rematch", { p_room: room.id })} disabled={me?.rematch}>
              {me?.rematch ? "Rematch offered…" : opp?.rematch ? `Accept rematch` : "Rematch"}
            </Button>
          )}
        </>
      )}
      {phase === "idle" && <p className="text-muted-foreground">Join a queue to start.</p>}
    </div>
  )

  return (
    <>
      {canPop && !pip && phase !== "idle" && (
        <Button size="sm" variant="secondary" className="fixed bottom-4 right-4 z-50 gap-1.5 shadow-lg" onClick={popOut}>
          <PictureInPicture2 className="h-4 w-4" /> Pop out over your game
        </Button>
      )}
      {pip && createPortal(mini, pip.document.body)}
      {askReport && room && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm space-y-4 rounded-lg border bg-background p-5">
            <p className="text-lg font-semibold">Back from the game? How did it go?</p>
            <p className="text-sm text-muted-foreground">vs {opp?.display_name} · {room.game.name}</p>
            <div className="flex flex-wrap gap-2">
              {(["win", "loss", "draw"] as const).map((r) => (
                <Button key={r} onClick={async () => { await act("room_report", { p_room: room.id, p_result: r }); setAskReport(false) }}>
                  {r === "win" ? "I won" : r === "loss" ? "I lost" : "Draw"}
                </Button>
              ))}
              <Button variant="ghost" onClick={() => setAskReport(false)}>
                Still playing
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
