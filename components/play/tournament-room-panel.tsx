"use client"

import { useState } from "react"
import Link from "next/link"
import { Clock, Loader2, Trophy } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import type { MatchRoom } from "@/lib/play/types"
import { MatchVideo } from "@/components/play/match-video"

/*
  The tournament half of a match room (migrations 158-159). Ready check with the no-show clock (D-038),
  "I need more time" (an extension_request ticket staff see in their portal, which holds the automatic
  win), score entry by seat through the tournament referee (tournament_report_result), and the result.
*/

const REPORT_REASONS: Record<string, string> = {
  disputed_wait_for_organizer: "Your results disagree, so the match is disputed. Staff will decide it.",
  round_not_active: "This round isn't running, so results can't be reported.",
  not_your_match: "Only the two players (or staff) can report this match.",
}

export function TournamentRoomPanel({ room, roomId, onChange }: { room: MatchRoom; roomId: string; onChange: () => void }) {
  const t = room.tournament!
  const supabase = createClient()
  const me = room.players.find((p) => p.user_id === room.me)
  const seat1 = room.players.find((p) => p.seat === 1)
  const seat2 = room.players.find((p) => p.seat === 2)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [score, setScore] = useState({ p1: "", p2: "", d: "0" })
  const left = room.no_show_at ? Math.max(0, Math.ceil((Date.parse(room.no_show_at) - Date.now()) / 1000)) : null
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

  async function ready() {
    setBusy(true)
    const { error } = await supabase.rpc("room_ready", { p_room: roomId })
    setBusy(false)
    if (error) setNote(error.message)
    onChange()
  }

  async function needTime() {
    setBusy(true)
    const { data, error } = await supabase.rpc("open_tournament_ticket", {
      p_tournament: t.id, p_category: "extension_request", p_title: `Need more time: round ${t.round ?? "?"}`,
      p_body: "Asked from the match room before the no-show deadline.", p_match: t.match_id, p_severity: "medium",
    })
    setBusy(false)
    const ok = !error && (data as { ok?: boolean } | null)?.ok !== false
    setNote(ok
      ? "Staff have your request. The automatic win is on hold until they decide; keep this page open."
      : error?.message || (data as { reason?: string } | null)?.reason || "Couldn't send the request.")
  }

  async function report() {
    const p1 = Number(score.p1), p2 = Number(score.p2), d = Number(score.d || 0)
    if (![p1, p2, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 9)) { setNote("Enter game wins for both seats (0-9)."); return }
    setBusy(true)
    const { data, error } = await supabase.rpc("tournament_report_result", { p_match: t.match_id, p_p1_wins: p1, p_p2_wins: p2, p_draws: d })
    setBusy(false)
    const res = data as { ok?: boolean; status?: string; reason?: string } | null
    if (error || res?.ok === false) setNote(REPORT_REASONS[res?.reason ?? ""] || error?.message || res?.reason || "Not saved")
    else setNote(res?.status === "confirmed" ? "Both reports match: result confirmed." : "Your result is in. Waiting for your opponent to report the same score.")
    onChange()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href={`/esports/tournaments/${t.slug}`} className="font-semibold hover:underline">{t.name}</Link>
        <span className="text-muted-foreground">· Round {t.round ?? "?"}{t.table ? ` · Table ${t.table}` : ""}</span>
      </div>

      {room.status === "ready_check" && (
        <div className="space-y-3 rounded-lg border border-primary/50 p-5">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <Clock className="h-5 w-5" />
            {left === null ? "Staff are deciding this match." : `Ready up: ${mmss(left)}`}
          </p>
          <p className="text-sm text-muted-foreground">
            If your opponent doesn&apos;t ready up within {t.no_show_minutes} minutes, you get the win 2-0 (staff can review it).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" onClick={ready} disabled={busy || me?.ready}>
              {me?.ready ? "Waiting for opponent…" : "Ready"}
            </Button>
            {!me?.ready && (
              <Button variant="outline" onClick={needTime} disabled={busy}>I need more time</Button>
            )}
          </div>
        </div>
      )}

      {(room.status === "ready_check" || room.status === "playing") && <MatchVideo roomId={roomId} />}

      {room.status === "playing" && (
        <div className="space-y-3 rounded-lg border p-5">
          <p className="font-medium">Report the score by seat (game wins)</p>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <label className="space-y-1"><span>{seat1?.display_name ?? "Player 1"}</span>
              <Input inputMode="numeric" value={score.p1} onChange={(e) => setScore({ ...score, p1: e.target.value })} /></label>
            <label className="space-y-1"><span>{seat2?.display_name ?? "Player 2"}</span>
              <Input inputMode="numeric" value={score.p2} onChange={(e) => setScore({ ...score, p2: e.target.value })} /></label>
            <label className="space-y-1"><span>Drawn games</span>
              <Input inputMode="numeric" value={score.d} onChange={(e) => setScore({ ...score, d: e.target.value })} /></label>
          </div>
          <Button onClick={report} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit result</Button>
          <p className="text-xs text-muted-foreground">Both players report; matching scores confirm. Different scores go to staff.</p>
        </div>
      )}

      {["completed", "disputed", "ended", "cancelled"].includes(room.status) && (
        <div className="space-y-3 rounded-lg border p-5">
          <p className="flex items-center gap-2 text-lg font-semibold">
            <Trophy className="h-5 w-5 text-primary" />
            {room.end_reason === "no_show"
              ? room.winner_id === room.me ? "Your opponent didn't show: you won 2-0." : "You didn't ready up in time, so the match went 2-0 to your opponent. Open a ticket if that's wrong."
              : room.end_reason === "nobody_readied" ? "Neither player readied up. Staff will decide this match."
              : room.status === "completed" ? (room.is_draw ? "Draw." : room.winner_id === room.me ? "You won." : `${room.players.find((p) => p.user_id === room.winner_id)?.display_name ?? "Your opponent"} won.`)
              : "This room has closed."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link href="/dashboard/player-controller">Back to my tournament</Link></Button>
            <Button asChild variant="outline"><Link href={`/esports/tournaments/${t.slug}`}>Tournament page</Link></Button>
          </div>
        </div>
      )}

      {note && <p className="rounded-md border p-3 text-sm">{note}</p>}
    </div>
  )
}
