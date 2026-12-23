import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  GET /api/stores/export/<tournament>?format=eventlink|melee|startgg|toornament|standings|json
  The organiser's files for the official workflow (store_tournament_export, migration 198; organisers only, checked in the
  database with the caller's own session). Shaped for entry or reconciliation in each system; MAJH never claims these are
  sanctioned results. Player names inside: sensitive, never cached.
*/
type Match = { table: string | null; bye: boolean; p1: string | null; p1_username: string | null; p2: string | null; p2_username: string | null; p1_wins: number; p2_wins: number; draws: number; status: string; winner: string | null }
type Exp = {
  ok: boolean; reason?: string
  tournament: { name: string; format: string | null; start: string | null; official_label: string; official_ref: string | null; store: string | null; game: string | null }
  players: Array<{ name: string; username: string | null; status: string; seed: number | null }>
  rounds: Array<{ number: number; type: string | null; status: string; matches: Match[] }>
  standings: Array<{ standing: number | null; name: string; username: string | null; points: number; match_wins: number; match_losses: number; match_draws: number; byes: number; omw_percent: number | null; gw_percent: number | null; ogw_percent: number | null; is_dropped: boolean }>
}

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s                 // keep spreadsheets from running a cell as a formula
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
const pct = (n: number | null) => (n == null ? "" : (Number(n) * (Number(n) <= 1 ? 100 : 1)).toFixed(2))

export async function GET(request: Request, { params }: { params: Promise<{ tournamentId: string }> }) {
  const { tournamentId } = await params
  const format = new URL(request.url).searchParams.get("format") ?? "json"
  if (!/^[0-9a-f-]{36}$/i.test(tournamentId)) return NextResponse.json({ error: "Bad tournament id" }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Sign in as the tournament's organiser." }, { status: 401 })
  const { data, error } = await supabase.rpc("store_tournament_export", { p_tournament: tournamentId })
  const e = data as Exp | null
  if (error || !e?.ok) return NextResponse.json({ error: e?.reason === "not_organizer" ? "Only the tournament's organisers can download this." : e?.reason ?? error?.message ?? "Not found" }, { status: e?.reason === "not_organizer" ? 403 : 404 })

  const base = e.tournament.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "tournament"
  const matches = e.rounds.flatMap((r) => r.matches.map((m, i) => ({ round: r.number, i: i + 1, ...m })))
  let body: string; let name: string; let type = "text/csv; charset=utf-8"
  switch (format) {
    case "eventlink":
      name = `${base}-eventlink-reconciliation.csv`
      body = csv([["Event", e.tournament.name], ["EventLink event", e.tournament.official_ref ?? ""], ["Note", "Reconciliation only: enter results in EventLink; the official record is EventLink's."], [],
        ["Round", "Table", "Seat 1", "Seat 1 username", "Seat 2", "Seat 2 username", "Seat 1 games won", "Seat 2 games won", "Draws", "Status"],
        ...matches.map((m) => [m.round, m.bye ? "BYE" : m.table, m.p1, m.p1_username, m.bye ? "" : m.p2, m.bye ? "" : m.p2_username, m.p1_wins, m.p2_wins, m.draws, m.status])])
      break
    case "melee":
      name = `${base}-melee-results.csv`
      body = csv([["Round", "Table", "Player 1", "Player 2", "Player 1 Wins", "Player 2 Wins", "Draws"],
        ...matches.map((m) => [m.round, m.bye ? "" : m.table, m.p1_username ?? m.p1, m.bye ? "BYE" : (m.p2_username ?? m.p2), m.p1_wins, m.p2_wins, m.draws])])
      break
    case "startgg":
      name = `${base}-startgg-sets.csv`
      body = csv([["Round", "Set", "Station", "Entrant 1", "Entrant 2", "Entrant 1 Score", "Entrant 2 Score", "Winner"],
        ...matches.filter((m) => !m.bye).map((m) => [m.round, m.i, m.table, m.p1, m.p2, m.p1_wins, m.p2_wins, m.winner ?? ""])])
      break
    case "toornament":
      name = `${base}-toornament-matches.csv`
      body = csv([["Round", "Match", "Participant 1", "Participant 2", "Score 1", "Score 2", "Status"],
        ...matches.map((m) => [m.round, m.i, m.p1, m.bye ? "BYE" : m.p2, m.p1_wins, m.p2_wins, m.status === "confirmed" ? "completed" : m.status])])
      break
    case "standings":
      name = `${base}-standings.csv`
      body = csv([["Rank", "Name", "Username", "Match points", "Wins", "Losses", "Draws", "Byes", "OMW%", "GW%", "OGW%", "Dropped"],
        ...e.standings.map((s) => [s.standing, s.name, s.username, s.points, s.match_wins, s.match_losses, s.match_draws, s.byes, pct(s.omw_percent), pct(s.gw_percent), pct(s.ogw_percent), s.is_dropped ? "yes" : ""])])
      break
    default:
      name = `${base}.json`; type = "application/json"
      body = JSON.stringify(e, null, 2)
  }
  return new NextResponse(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } })
}
