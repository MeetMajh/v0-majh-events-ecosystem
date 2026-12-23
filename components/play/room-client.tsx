"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Loader2, Copy, Check, Flag, ShieldBan, Send, Trophy, LogOut, Swords } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { TournamentRoomPanel } from "@/components/play/tournament-room-panel"
import { MatchVideo } from "@/components/play/match-video"
import { FriendInvite } from "@/components/play/friend-invite"
import { OpenBoardButton } from "@/components/overlay/open-board-button"
import { useWakeLock } from "@/lib/use-wake-lock"
import { usePipMode } from "@/lib/native-screen"
import { reasonText, recordText, type MatchRoom, type RoomMessage } from "@/lib/play/types"

/*
  /play/room/<id>: the match room (migration 138). Ready check -> both IDs shown -> play in the game ->
  each player reports -> done. Chat, leave, block and report are always here (D-033). The room,
  its players and its messages are Realtime tables, readable only by the two players.
*/

const HOW_TO: Record<MatchRoom["game"]["join_method"], (seat1: string) => string> = {
  direct_challenge: (seat1) =>
    `${seat1} sends the challenge: in MTG Arena open Social (bottom right), add your opponent's Arena ID, then challenge them from the Challenges folder with the agreed format. The other player accepts.`,
  lobby_code: (seat1) => `${seat1} hosts: make a room in the game and post its room code in this chat. The other player joins it.`,
  gamertag: (seat1) => `${seat1} sends the invite: add your opponent by the ID shown, then invite them to a private/custom match.`,
  in_person: () => "Sit down at your table and play. Report the result here when you finish.",
}

export function RoomClient({ roomId }: { roomId: string }) {
  const supabase = useMemo(() => createClient(), [])
  const [room, setRoom] = useState<MatchRoom | null>(null)
  // phones and tablets keep the screen on during the ready check and the match
  useWakeLock(room?.status === "ready_check" || room?.status === "playing")
  const [denied, setDenied] = useState(false)
  // the MAJH app floating over a game: a compact view of the room
  const pip = usePipMode()
  const [messages, setMessages] = useState<RoomMessage[]>([])
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [blockTarget, setBlockTarget] = useState<string | null>(null)
  const [, tick] = useState(0)
  const chatEnd = useRef<HTMLDivElement>(null)

  const loadRoom = useCallback(async () => {
    const { data, error } = await supabase.rpc("match_room", { p_room: roomId })
    if (error) {
      // only "not your room" closes the page; a dropped connection is retried by the next refresh
      if (error.code === "42501") setDenied(true)
      return
    }
    setRoom(data as MatchRoom)
  }, [supabase, roomId])

  const loadMessages = useCallback(async () => {
    const { data } = await supabase
      .from("match_room_messages")
      .select("id, user_id, body, created_at")
      .eq("room_id", roomId)
      .order("id", { ascending: true })
      .limit(200)
    setMessages((data as RoomMessage[] | null) ?? [])
  }, [supabase, roomId])

  useEffect(() => {
    void loadRoom()
    void loadMessages()
    const channel = supabase
      .channel(`room:${roomId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "match_rooms", filter: `id=eq.${roomId}` }, () => void loadRoom())
      .on("postgres_changes", { event: "*", schema: "public", table: "match_room_players", filter: `room_id=eq.${roomId}` }, () => void loadRoom())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "match_room_messages", filter: `room_id=eq.${roomId}` }, () => void loadMessages())
      .subscribe()
    const poll = setInterval(() => {
      void loadRoom()
      void loadMessages()
    }, 10000)
    const clock = setInterval(() => tick((n) => n + 1), 1000)
    return () => {
      clearInterval(poll)
      clearInterval(clock)
      void supabase.removeChannel(channel)
    }
  }, [supabase, roomId, loadRoom, loadMessages])

  // who has this room open right now (Realtime presence), so "Rematch" and the chat say whether anyone is there
  const [here, setHere] = useState<Set<string>>(new Set())
  useEffect(() => {
    let active = true
    let ch: ReturnType<typeof supabase.channel> | null = null
    void supabase.auth.getUser().then(({ data }) => {
      const uid = data.user?.id
      if (!uid || !active) return
      ch = supabase.channel(`presence:match-room:${roomId}`, { config: { presence: { key: uid } } })
      ch.on("presence", { event: "sync" }, () => {
        if (ch) setHere(new Set(Object.keys(ch.presenceState())))
      }).subscribe((status) => {
        if (status === "SUBSCRIBED") void ch?.track({ at: Date.now() })
      })
    })
    return () => {
      active = false
      if (ch) void supabase.removeChannel(ch)
    }
  }, [supabase, roomId])

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
  }, [messages.length])

  async function act(fn: string, args: Record<string, unknown>) {
    setBusy(true)
    setNote(null)
    const { data, error } = await supabase.rpc(fn, args)
    const r = data as { ok?: boolean; reason?: string } | null
    if (error || r?.ok === false) setNote(reasonText(r?.reason))
    await loadRoom()
    await loadMessages()
    setBusy(false)
    return r
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    setText("")
    await act("room_say", { p_room: roomId, p_body: body })
  }

  if (denied) {
    return (
      <div className="rounded-lg border p-6">
        <p>This room is private to its two players.</p>
        <Button asChild variant="link" className="px-0">
          <Link href="/play">Back to the queue</Link>
        </Button>
      </div>
    )
  }
  if (!room) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />

  const me = room.players.find((p) => p.user_id === room.me)
  const others = room.players.filter((p) => p.user_id !== room.me)
  const opp = others[0]
  const pod = (room.max_players ?? 2) > 2 || room.players.length > 2
  const maxPlayers = room.max_players ?? 2
  const isHost = me?.seat === 1
  const allReady = room.players.length >= 2 && room.players.every((p) => p.ready)
  const nameList = (ps: typeof others) => ps.map((p) => p.display_name).join(", ")
  const seat1 = room.players.find((p) => p.seat === 1)
  const secondsLeft = room.ready_deadline ? Math.max(0, Math.ceil((Date.parse(room.ready_deadline) - Date.now()) / 1000)) : 0
  const ended = ["completed", "disputed", "ended", "cancelled"].includes(room.status)
  // after a result the room stays together (chat, and video in friends rooms) until each player leaves, up to 3 h
  const lounge = ended && room.status !== "cancelled" && !!room.started_at && !!me && !me.left
    && !!room.ended_at && Date.now() - Date.parse(room.ended_at) < 3 * 3600_000
  const chatOpen = !ended || lounge
  const oppHere = !!opp && !opp.left && here.has(opp.user_id)
  const othersIn = others.filter((p) => !p.left)
  const othersHere = othersIn.filter((p) => here.has(p.user_id))
  const rematchOffers = others.filter((p) => p.rematch && !p.left)
  const names = (id: string | null) => (id === null ? "MAJH" : room.players.find((p) => p.user_id === id)?.display_name ?? "Player")

  if (pip) {
    return (
      <div className="fixed inset-0 z-[200] space-y-2 overflow-hidden bg-background p-2 text-xs">
        <p className="font-semibold">{room.game.name} · {room.status === "playing" ? "playing" : room.status.replace("_", " ")}</p>
        <p className="text-muted-foreground">
          {others.map((p) => `${p.display_name}: ${p.left ? "left" : here.has(p.user_id) ? "here" : "away"}`).join(" · ")}
        </p>
        <div className="space-y-1">
          {messages.slice(-5).map((m) => (
            <p key={m.id} className={cn("break-words", m.user_id === null && "italic text-muted-foreground")}>
              {m.user_id !== null && <span className="font-medium">{names(m.user_id)}: </span>}{m.body}
            </p>
          ))}
        </div>
      </div>
    )
  }

  async function copyOpp() {
    if (!opp?.handle) return
    await navigator.clipboard.writeText(opp.handle)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr,360px]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{room.game.name}</Badge>
          {room.format_label && <Badge variant="secondary">{room.format_label}</Badge>}
          {room.rematch_of && <Badge variant="secondary">Rematch</Badge>}
          {room.kind === "tournament"
            ? <Badge variant="outline">Tournament match</Badge>
            : room.kind === "friend"
              ? <Badge variant="outline">Friends room · on camera · unranked</Badge>
              : <Badge variant="outline">Casual · unranked · no prizes</Badge>}
          {opp && room.h2h && room.h2h.played > 0 && (
            <span className="text-sm text-muted-foreground">
              You&apos;re {recordText(room.h2h)} vs {opp.display_name}
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {room.players.map((p) => (
            <div key={p.user_id} className={cn("rounded-lg border p-4", p.user_id === room.me && "border-primary/50")}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {p.display_name}
                  {p.user_id === room.me && <span className="text-muted-foreground"> (you)</span>}
                </span>
                {room.status === "ready_check" && (
                  <Badge variant={p.ready ? "default" : "outline"}>{p.ready ? "Ready" : "Not ready"}</Badge>
                )}
                {room.status === "playing" && p.reported && <Badge variant="secondary">Reported</Badge>}
                {p.left ? <Badge variant="outline">Left</Badge>
                  : p.user_id !== room.me && <Badge variant={here.has(p.user_id) ? "secondary" : "outline"}>{here.has(p.user_id) ? "Here now" : "Away"}</Badge>}
              </div>
              {room.kind === "friend" ? (
                <div className="mt-2 text-sm text-muted-foreground">Plays on camera</div>
              ) : <div className="mt-2 text-sm text-muted-foreground">
                {room.game.handle_label ?? "Game ID"}:{" "}
                <span className="font-mono text-foreground">{p.handle ?? "shown when both are ready"}</span>
                {p.platform && <> · {p.platform}</>}
              </div>}
            </div>
          ))}
        </div>

        {room.kind === "friend" && room.status === "ready_check" && room.players.length < maxPlayers && room.invite_code && (
          <FriendInvite code={room.invite_code} gameName={room.game.name} seatsLeft={maxPlayers - room.players.length} />
        )}

        {room.kind === "friend" && (room.status === "ready_check" || room.status === "playing" || lounge) && (
          <MatchVideo roomId={roomId} />
        )}

        {room.kind === "tournament" && room.tournament && (
          <TournamentRoomPanel room={room} roomId={roomId} onChange={() => void loadRoom()} />
        )}

        {room.kind === "spar" && room.status === "ready_check" && (
          <div className="space-y-3 rounded-lg border border-primary/50 p-5">
            <p className="text-lg font-semibold">Match found! Ready up: {secondsLeft}s</p>
            <div className="flex gap-2">
              <Button size="lg" onClick={() => act("room_ready", { p_room: roomId })} disabled={busy || me?.ready}>
                {me?.ready ? "Waiting for opponent…" : "Ready"}
              </Button>
              <Button variant="outline" onClick={() => act("room_leave", { p_room: roomId })} disabled={busy}>
                Decline
              </Button>
            </div>
          </div>
        )}

        {room.kind === "friend" && room.status === "ready_check" && (
          <div className="space-y-3 rounded-lg border border-primary/50 p-5">
            <p className="text-lg font-semibold">
              {room.players.length < 2
                ? pod ? "Waiting for your friends to open the link…" : "Waiting for your friend to open the link…"
                : !me?.ready
                  ? "Turn your camera on, point it at your play area, then press Ready."
                  : !allReady
                    ? `Waiting for ${nameList(others.filter((p) => !p.ready))} to press Ready…`
                    : isHost
                      ? `Everyone here is ready (${room.players.length} of ${maxPlayers}). Start now, or wait for more players.`
                      : `Everyone here is ready. Waiting for the host to start, or for more players.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={() => act("room_ready", { p_room: roomId })} disabled={busy || me?.ready}>
                {me?.ready ? "You're ready" : "Ready"}
              </Button>
              {isHost && allReady && room.players.length < maxPlayers && (
                <Button size="lg" variant="secondary" onClick={() => act("room_start", { p_room: roomId })} disabled={busy}>
                  Start with {room.players.length} players
                </Button>
              )}
              <Button variant="outline" onClick={() => act("room_leave", { p_room: roomId })} disabled={busy}>
                Close room
              </Button>
            </div>
          </div>
        )}

        {room.status === "playing" && (
          <div className="space-y-4 rounded-lg border p-5">
            {room.kind === "tournament" && <p className="text-sm font-medium">Find your opponent and play:</p>}
            {room.kind === "friend" ? (
              <p className="flex items-center gap-2 text-sm">
                <Swords className="h-5 w-5 text-primary" />
                Play on camera: keep your board in view, use the chat for anything you need to say.
              </p>
            ) : <>
            <div className="flex flex-wrap items-center gap-3">
              <Swords className="h-5 w-5 text-primary" />
              <span className="font-semibold">Your opponent&apos;s {room.game.handle_label ?? "Game ID"}:</span>
              <span className="font-mono text-lg">{opp?.handle}</span>
              <Button size="sm" variant="outline" onClick={copyOpp}>
                {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {HOW_TO[room.game.join_method](seat1?.user_id === room.me ? "You" : seat1?.display_name ?? "Player 1")}
            </p>
            {room.game.handle_help && <p className="text-xs text-muted-foreground">{room.game.handle_help}</p>}
            </>}
            {room.kind !== "tournament" && <div className="space-y-2">
              <p className="text-sm font-medium">
                {me?.reported
                  ? `You reported: ${me.report}. Waiting for ${pod ? "the others" : "your opponent"}.`
                  : pod ? "When the game is over, report your own result (one winner; everyone else reports a loss):" : "When you're done, report the result:"}
              </p>
              <div className="flex flex-wrap gap-2">
                {(["win", "loss", "draw"] as const).map((r) => (
                  <Button key={r} variant={me?.report === r ? "default" : "outline"} onClick={() => act("room_report", { p_room: roomId, p_result: r })} disabled={busy}>
                    {r === "win" ? "I won" : r === "loss" ? "I lost" : "Draw"}
                  </Button>
                ))}
              </div>
            </div>}
          </div>
        )}

        {ended && room.kind !== "tournament" && (
          <div className="space-y-3 rounded-lg border p-5">
            <p className="flex items-center gap-2 text-lg font-semibold">
              <Trophy className="h-5 w-5 text-primary" />
              {room.status === "completed"
                ? room.is_draw
                  ? "Draw."
                  : room.winner_id === room.me
                    ? "You won. GG!"
                    : `${names(room.winner_id)} won. GG!`
                : room.status === "disputed"
                  ? "The two results disagree, so this match is marked disputed (unranked, nothing else changes)."
                  : room.end_reason === "ready_check_missed"
                    ? "The ready check was missed."
                    : room.end_reason === "invite_expired"
                      ? "The invite expired before anyone joined."
                      : room.kind === "friend" && !room.started_at
                        ? "This room was closed before the match started."
                    : "This match ended without a result."}
            </p>
            {rematchOffers.length > 0 && !me?.rematch && room.started_at && !room.rematch_room_id && (
              <p className="text-sm">{nameList(rematchOffers)} {rematchOffers.length > 1 ? "want" : "wants"} a rematch.</p>
            )}
            {others.length > 0 && room.started_at && !room.rematch_room_id && (
              <p className="text-sm text-muted-foreground">
                {othersIn.length === 0
                  ? `${nameList(others)} ${others.length > 1 ? "have" : "has"} left the room.`
                  : othersHere.length > 0
                    ? `${nameList(othersHere)} ${othersHere.length > 1 ? "are" : "is"} still here${lounge ? ": keep talking, rematch, or leave when you're done." : "."}`
                    : `${nameList(othersIn)} ${othersIn.length > 1 ? "aren't" : "isn't"} looking at this room right now.`}
                {pod && othersIn.length > 0 && othersIn.length < others.length && ` (${nameList(others.filter((p) => p.left))} left; a rematch is for everyone still here.)`}
                {me?.rematch && othersIn.length > 0 && " Your rematch offer is waiting for them."}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {room.started_at && !room.rematch_room_id && (
                <Button
                  variant={rematchOffers.length > 0 ? "default" : "outline"}
                  onClick={() => act("room_rematch", { p_room: roomId })}
                  disabled={busy || me?.rematch || othersIn.length === 0 || me?.left}
                >
                  {me?.rematch ? "Rematch offered: waiting…" : rematchOffers.length > 0 ? "Accept rematch" : "Rematch"}
                </Button>
              )}
              {room.kind === "friend" ? (
                <Button asChild variant={rematchOffers.length > 0 ? "outline" : "default"}>
                  <Link href="/play/friend">New friends room</Link>
                </Button>
              ) : (
                <Button asChild variant={rematchOffers.length > 0 ? "outline" : "default"}>
                  <Link href={`/play/${room.game.slug}`}>Queue again</Link>
                </Button>
              )}
              <Button asChild variant="ghost">
                <Link href="/play/history">My record</Link>
              </Button>
            </div>
          </div>
        )}

        {note && <p className="text-sm text-muted-foreground">{note}</p>}

        <div className="flex flex-wrap gap-2 border-t pt-4">
          {me && !ended && (
            /* Life totals for streaming this match (migration 203): pods open as Commander, 1 v 1 as the default format. */
            <OpenBoardButton kind="room" refId={roomId} format={pod ? "commander" : null} label="Life totals for my stream" variant="ghost" />
          )}
          {!ended && room.status !== "ready_check" && (
            <Button variant="ghost" size="sm" onClick={() => act("room_leave", { p_room: roomId })} disabled={busy}>
              <LogOut className="mr-1 h-4 w-4" /> Leave room
            </Button>
          )}
          {lounge && (
            <Button variant="ghost" size="sm" onClick={() => act("room_leave", { p_room: roomId })} disabled={busy}>
              <LogOut className="mr-1 h-4 w-4" /> Leave room (ends chat and video for you)
            </Button>
          )}
          {others.map((o) =>
            blockTarget === o.user_id ? (
              <span key={o.user_id} className="flex flex-wrap items-center gap-2 text-sm">
                Block {o.display_name} and report to moderators?
                {(["harassment", "hate_speech", "spam", "other"] as const).map((reason) => (
                  <Button
                    key={reason}
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await act("player_block", { p_user: o.user_id, p_report_reason: reason, p_message: null, p_room: roomId })
                      setBlockTarget(null)
                      setNote(`${o.display_name} is blocked and reported. You won't be matched again.`)
                    }}
                  >
                    {reason.replace("_", " ")}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await act("player_block", { p_user: o.user_id, p_report_reason: null, p_message: null, p_room: roomId })
                    setBlockTarget(null)
                    setNote(`${o.display_name} is blocked. You won't be matched again.`)
                  }}
                >
                  Just block
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setBlockTarget(null)}>Cancel</Button>
              </span>
            ) : (
              <Button key={o.user_id} variant="ghost" size="sm" onClick={() => setBlockTarget(o.user_id)}>
                <ShieldBan className="mr-1 h-4 w-4" /> Block or report{others.length > 1 ? ` ${o.display_name}` : ""}
                <Flag className="ml-1 h-3.5 w-3.5" />
              </Button>
            ))}
        </div>
      </div>

      <div className="flex h-[480px] flex-col rounded-lg border">
        <div className="border-b px-4 py-2 text-sm font-medium">Room chat</div>
        <div className="flex-1 space-y-2 overflow-y-auto p-3 text-sm">
          {messages.map((m) => (
            <div key={m.id} className={cn(m.user_id === null && "text-muted-foreground italic")}>
              {m.user_id !== null && <span className="font-medium">{names(m.user_id)}: </span>}
              {m.body}
            </div>
          ))}
          <div ref={chatEnd} />
        </div>
        <form onSubmit={send} className="flex gap-2 border-t p-2">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={chatOpen ? (pod ? "Message the table" : "Message your opponent") : "This room is closed"}
            maxLength={500}
            disabled={!chatOpen}
          />
          <Button type="submit" size="icon" disabled={!text.trim() || !chatOpen} aria-label="Send">
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  )
}
