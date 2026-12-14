"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Loader2, Swords, Users, Clock, Bell } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { DiscordLinkButton } from "@/components/play/discord-link"
import { reasonText, sourceFromUrl, type QueueGame, type QueueState } from "@/lib/play/types"

/*
  /play/<game>: the open queue for one game (migration 138). Casual 1v1, unranked, no prizes.
  Steps the player through what the database asks for (sign-in, date of birth, game ID), then
  waits; Realtime on the player's own queue entry moves them to the room the moment a match is made.
*/
export function QueueClient({ game }: { game: QueueGame }) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const params = useSearchParams()

  const [state, setState] = useState<QueueState | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [format, setFormat] = useState(game.formats[0]?.key ?? "")
  const [platform, setPlatform] = useState<string>(game.platforms[0] ?? "")
  const [handle, setHandle] = useState("")
  const [dob, setDob] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  const [, tick] = useState(0)
  const source = useRef<Record<string, string>>({})

  const refresh = useCallback(async () => {
    const { data } = await supabase.rpc("my_queue_state")
    const s = (data as QueueState | null) ?? { signed_in: false }
    setState(s)
    if (s.room_id) router.push(`/play/room/${s.room_id}`)
    if (s.entry?.status === "waiting") setWaitingSince(Date.parse(s.entry.created_at))
    else setWaitingSince(null)
    if (s.handles?.[game.slug]) setHandle((h) => h || s.handles![game.slug])
  }, [supabase, router, game.slug])

  useEffect(() => {
    source.current = sourceFromUrl(new URLSearchParams(params.toString()), document.referrer)
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
    void refresh()
  }, [supabase, refresh, params])

  // Realtime on my own queue entry; a slow poll as a safety net.
  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`queue:${userId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_entries", filter: `user_id=eq.${userId}` }, () => {
        void refresh()
      })
      .subscribe()
    const poll = setInterval(() => void refresh(), 8000)
    return () => {
      clearInterval(poll)
      void supabase.removeChannel(channel)
    }
  }, [supabase, userId, refresh])

  useEffect(() => {
    if (!waitingSince) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [waitingSince])

  const signInHref = `/auth/login?next=${encodeURIComponent(`/play/${game.slug}${params.toString() ? `?${params}` : ""}`)}`

  async function saveDob() {
    setBusy(true)
    setMessage(null)
    const { data } = await supabase.rpc("set_my_birthday", { p_date: dob })
    const r = data as { ok: boolean; reason?: string } | null
    if (!r?.ok) setMessage(reasonText(r?.reason))
    await refresh()
    setBusy(false)
  }

  async function saveHandle() {
    setBusy(true)
    setMessage(null)
    const { data } = await supabase.rpc("set_game_handle", { p_game: game.slug, p_handle: handle })
    const r = data as { ok: boolean; reason?: string; example?: string } | null
    setMessage(r?.ok ? `${game.handle_label} saved.` : reasonText(r?.reason, { example: r?.example ?? undefined }))
    await refresh()
    setBusy(false)
  }

  async function join() {
    setBusy(true)
    setMessage(null)
    // Ask once for browser notifications so "match found" reaches a background tab.
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission()
    }
    const res = await fetch("/api/play/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game: game.slug, format, platform: game.platforms.length ? platform : null, source: source.current }),
    })
    const r = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string; handle_label?: string; room_id?: string }
    if (!r.ok) setMessage(reasonText(r.reason, { handle_label: r.handle_label }))
    if (r.room_id) router.push(`/play/room/${r.room_id}`)
    await refresh()
    setBusy(false)
  }

  async function leave() {
    setBusy(true)
    await supabase.rpc("queue_leave")
    await refresh()
    setBusy(false)
  }

  // When a match lands while this tab is in the background.
  useEffect(() => {
    if (state?.room_id && typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
      new Notification("Match found on MAJH", { body: `${game.name}: ready up within 30 seconds.` })
    }
  }, [state?.room_id, game.name])

  const savedHandle = state?.handles?.[game.slug]
  const waitingHere = state?.entry?.status === "waiting" && state.entry.game.slug === game.slug
  const waitingElsewhere = state?.entry?.status === "waiting" && state.entry.game.slug !== game.slug
  const seconds = waitingSince ? Math.max(0, Math.floor((Date.now() - waitingSince) / 1000)) : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Badge variant="secondary" className="gap-1.5">
          <Users className="h-3.5 w-3.5" /> {game.waiting} waiting
        </Badge>
        <Badge variant="secondary" className="gap-1.5">
          <Swords className="h-3.5 w-3.5" /> {game.playing} playing
        </Badge>
        <span>Casual 1v1 · unranked · no prizes</span>
      </div>

      {state === null ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : !state.signed_in ? (
        <div className="space-y-3 rounded-lg border p-5">
          <p>Sign in to join the queue. Browsing is open to everyone.</p>
          <Button asChild>
            <Link href={signInHref}>Sign in to play</Link>
          </Button>
        </div>
      ) : state.age_block === "under_13" ? (
        <div className="rounded-lg border p-5">{reasonText("under_13")}</div>
      ) : state.age_block === "needs_birthday" ? (
        <div className="space-y-3 rounded-lg border p-5">
          <Label htmlFor="dob">Date of birth</Label>
          <p className="text-sm text-muted-foreground">The queue is for players 13 and older. This is asked once.</p>
          <div className="flex gap-2">
            <Input id="dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="max-w-xs" />
            <Button onClick={saveDob} disabled={!dob || busy}>
              Save
            </Button>
          </div>
        </div>
      ) : waitingHere ? (
        <div className="space-y-4 rounded-lg border border-primary/40 p-5">
          <div className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <div>
              <p className="font-medium">Looking for an opponent…</p>
              <p className="text-sm text-muted-foreground">
                <Clock className="mr-1 inline h-3.5 w-3.5" />
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} ·{" "}
                {game.formats.find((f) => f.key === state.entry?.format_key)?.label ?? state.entry?.format_key}
              </p>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Keep this tab open. When someone matches, you&apos;ll have 30 seconds to ready up.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={leave} disabled={busy}>
              Leave queue
            </Button>
            <DiscordLinkButton next={`/play/${game.slug}`} />
          </div>
        </div>
      ) : (
        <div className="space-y-5 rounded-lg border p-5">
          {waitingElsewhere && (
            <p className="text-sm text-muted-foreground">
              You&apos;re already waiting for {state.entry?.game.name}.{" "}
              <Link className="underline" href={`/play/${state.entry?.game.slug}`}>
                Go there
              </Link>{" "}
              or leave that queue first.
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor="handle">{game.handle_label}</Label>
            {game.handle_help && <p className="text-sm text-muted-foreground">{game.handle_help}</p>}
            <div className="flex gap-2">
              <Input
                id="handle"
                value={handle}
                placeholder={game.handle_example ?? ""}
                onChange={(e) => setHandle(e.target.value)}
                className="max-w-xs"
              />
              <Button variant={savedHandle && savedHandle === handle ? "outline" : "default"} onClick={saveHandle} disabled={busy || !handle}>
                {savedHandle && savedHandle === handle ? "Saved" : "Save"}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Format</Label>
            <div className="flex flex-wrap gap-2">
              {game.formats.map((f) => (
                <Button key={f.key} size="sm" variant={format === f.key ? "default" : "outline"} onClick={() => setFormat(f.key)}>
                  {f.label}
                  {game.waiting_by_format?.[f.key] ? ` · ${game.waiting_by_format[f.key]} waiting` : ""}
                </Button>
              ))}
            </div>
          </div>

          {game.platforms.length > 0 && (
            <div className="space-y-2">
              <Label>Platform</Label>
              <div className="flex flex-wrap gap-2">
                {game.platforms.map((p) => (
                  <Button key={p} size="sm" variant={platform === p ? "default" : "outline"} onClick={() => setPlatform(p)}>
                    {p}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={join} disabled={busy || !savedHandle || waitingElsewhere}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Swords className="mr-2 h-4 w-4" />}
              Find a match
            </Button>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Bell className="h-3.5 w-3.5" /> We&apos;ll notify this tab when you&apos;re matched.
            </span>
          </div>
        </div>
      )}

      {message && <p className="text-sm text-muted-foreground">{message}</p>}
    </div>
  )
}
