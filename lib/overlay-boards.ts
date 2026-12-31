"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/*
  Lower-third boards (migrations 203-206). The database is the only writer: every change goes through an
  overlay_board_* or placement_* function, and every surface (OBS overlay, controller, desks) reads
  overlay_board_state and follows Realtime on overlay_boards / overlay_board_seats.
*/

export type BoardFormat = {
  key: string
  label: string
  value_label: string
  starting_value: number
  seats_max: number
  poison_out: number | null
  commander_damage_out: number | null
  eliminate_at: number | null
  shows_commander: boolean
}

export type BoardSeat = {
  seat: number
  name: string
  avatar_url: string | null
  value: number
  poison: number
  commander_damage: Record<string, number>
  commander_name: string | null
  deck_name: string | null
  accent_color: string | null
  eliminated: boolean
  is_me: boolean | null
}

export type BoardPlacement = {
  id: string
  slot: "seat_badge" | "title_sponsor" | "corner_bug" | "lower_third_banner" | string
  seat: number | null
  short_code: string
  from: "overlay_board" | "tournament"
  sponsor: string
  kind: "logo" | "banner" | string
  image_url: string | null
  headline: string | null
  cta_label: string | null
  /** "Paid partnership" / "Sponsor" (migration 249); null for MAJH promoting itself. */
  disclosure?: string | null
}

export type BoardState = {
  found: boolean
  id: string
  kind: "tournament_match" | "room" | "stream_session" | "standalone"
  title: string | null
  status: "active" | "archived"
  layout: "corners" | "bottom" | "top"
  show_avatars: boolean
  show_commander: boolean
  show_title: boolean
  accent_color: string | null
  game_number: number
  updated_at: string
  tournament_match_id: string | null
  match_room_id: string | null
  stream_session_id: string | null
  can_write: boolean
  can_sponsor: boolean
  /** demo: a demonstration board; its engagement is kept but left out of sponsor reports (migration 209). */
  environment: "production" | "demo"
  is_owner: boolean
  format: BoardFormat
  seats: BoardSeat[]
  placements: BoardPlacement[]
}

export const SEAT_COLORS = ["#7c3aed", "#0ea5e9", "#ef4444", "#22c55e", "#f59e0b", "#ec4899", "#14b8a6", "#a3a3a3"]
export const seatColor = (s: Pick<BoardSeat, "seat" | "accent_color">) => s.accent_color || SEAT_COLORS[(s.seat - 1) % SEAT_COLORS.length]

export const SHORT_LINK_HOST = "majhevents.com"
export const shortLink = (code: string) => `${SHORT_LINK_HOST}/go/${code}`

const REASONS: Record<string, string> = {
  sign_in: "Sign in first.",
  switched_off: "This feature is switched off on the platform right now.",
  bad_kind: "That kind of board doesn't exist.",
  missing_context: "Pick the match, room or stream this board belongs to.",
  not_found: "That match, room or stream wasn't found.",
  not_allowed: "Only the board's owner, its helpers, and the people running this match or stream can change it.",
  unknown_format: "That game format isn't available.",
  bad_amount: "Enter a whole number that isn't zero.",
  board_archived: "This board is archived. Restore it in Settings to change it.",
  no_seat: "That seat isn't on this board.",
  no_poison_in_format: "This game format has no poison counters.",
  no_commander_damage_in_format: "This game format doesn't track commander damage.",
  bad_from_seat: "Pick another seat's commander as the source of the damage.",
  bad_field: "That counter doesn't exist.",
  bad_name: "Names are 1 to 60 characters.",
  bad_color: "Colours are written like #7c3aed.",
  bad_avatar: "Picture links must start with https://",
  owner_only: "Only the board's owner can do that.",
  no_such_person: "No MAJH account matches that person.",
  bad_layout: "Pick corners, bottom or top.",
  bad_status: "That status doesn't exist.",
  context_has_board: "This match already has an active board. Archive that one first.",
  bad_seats: "Enter a number of seats.",
  too_many_seats: "This game format can't have that many seats.",
  https_only: "Links must start with https://",
  too_many_sponsors: "You already own 10 sponsor accounts.",
  admin_only: "Only platform admins can do that.",
  last_owner: "A sponsor account needs at least one owner.",
  bad_role: "Pick owner, manager or analyst.",
  bad_kind_asset: "Pick logo or banner.",
  needs_image: "A logo needs an image link.",
  needs_headline: "A banner needs a headline.",
  too_long: "Headlines are up to 90 characters and button labels up to 30.",
  bad_availability: "Pick open or invited.",
  moderators_only: "Only platform moderators review sponsor assets.",
  bad_decision: "Approve or reject.",
  reason_required: "Say why it was rejected, so the sponsor can fix it.",
  asset_not_found: "That asset isn't available.",
  asset_not_approved: "That asset hasn't been approved yet.",
  sponsor_suspended: "That sponsor's account is suspended.",
  not_invited: "This sponsor hasn't invited you to run that asset.",
  bad_slot: "That place on the overlay doesn't exist.",
  asset_does_not_fit_slot: "That asset doesn't fit there. Logos go on seat bars, the title or the corner; banners go along the bottom.",
  slot_has_no_seats: "That place isn't tied to a seat.",
  bad_window: "The end time has to be after the start and in the future.",
  slot_taken: "Something is already running there. End or pause it first.",
  not_qualified: "MAJH-sold sponsors run on streamers who meet the monthly threshold. Your progress is on the Sponsors page.",
  already_ended: "That placement has already ended.",
  owner_resumes: "Only the stream or event side can resume a placement.",
  one_scope: "Pick a sponsor or a stream owner for the report.",
  range_too_long: "Reports cover up to 400 days.",
  bad_environment: "Pick demo or real.",
  bad_rate: "Rates are between 0% and 100%.",
  default_below_minimum: "The default can't be below the minimum.",
  below_minimum: "That rate is below the platform minimum in force.",
  no_backdating: "Policy changes start now or later, never in the past.",
  bad_class: "Pick external or house.",
  house_needs_business: "A house sponsor must name the MAJH business it belongs to.",
}

/** Basis points as a percentage label: 5000 -> "50%", 5250 -> "52.5%". */
export const pct = (bps: number | null | undefined) => (bps === null || bps === undefined ? "-" : `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`)

export function reasonText(r: unknown, fallback = "That didn't work. Try again."): string {
  if (typeof r === "string" && REASONS[r]) return REASONS[r]
  return fallback
}

type RpcResult = { ok?: boolean; reason?: string; [k: string]: unknown }

/** Calls a board/sponsor function and returns {ok, error, data} with a readable error. */
export async function callRpc(fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; error?: string; data?: RpcResult }> {
  const supabase = createClient()
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { ok: false, error: "The server didn't accept that. Refresh and try again." }
  const d = (data ?? {}) as RpcResult
  if (d.ok === false) return { ok: false, error: reasonText(d.reason), data: d }
  return { ok: true, data: d }
}

/** The board's state, kept live through Realtime (seats and board row), with a slow refresh as a safety net. */
export function useBoardState(boardId: string | null | undefined, initial?: BoardState | null) {
  const [state, setState] = useState<BoardState | null>(initial ?? null)
  const [loaded, setLoaded] = useState(!!initial)
  const load = useCallback(async () => {
    if (!boardId) return
    const supabase = createClient()
    const { data } = await supabase.rpc("overlay_board_state", { p_board: boardId })
    setState((data as BoardState) ?? null)
    setLoaded(true)
  }, [boardId])

  useEffect(() => {
    if (!boardId) return
    load()
    const supabase = createClient()
    const ch = supabase
      .channel(`overlay-board-${boardId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "overlay_board_seats", filter: `board_id=eq.${boardId}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "overlay_boards", filter: `id=eq.${boardId}` }, () => load())
      .subscribe()
    // Placements change rarely and aren't on Realtime: refresh every 20 seconds.
    const t = setInterval(load, 20000)
    return () => { clearInterval(t); supabase.removeChannel(ch) }
  }, [boardId, load])

  return { state, loaded, reload: load, setState }
}

function viewerKey(): string {
  try {
    const k = "majh:viewer:v1"
    let v = localStorage.getItem(k)
    if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v) }
    return v
  } catch {
    return crypto.randomUUID()
  }
}

/**
 * Air time for sponsor placements while this overlay is on screen. Every 30 seconds the page reports each live
 * placement it shows; the server de-duplicates per viewer and 30-second window (placement_track).
 */
export function usePlacementAirTime(placements: BoardPlacement[] | undefined, surface: "obs" | "web" | "embed") {
  const ids = (placements ?? []).map((p) => p.id).sort().join(",")
  const last = useRef<number>(Date.now())
  useEffect(() => {
    if (!ids) return
    last.current = Date.now()
    const key = viewerKey()
    const send = (type: "air" | "impression") => {
      const now = Date.now()
      const ms = Math.min(30000, now - last.current)
      last.current = now
      const events = ids.split(",").map((id) => ({ placement_id: id, type, surface, ms }))
      fetch("/api/placements/track", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ viewer: key, events }),
        keepalive: true,
      }).catch(() => {})
    }
    if (surface !== "obs") send("impression")
    const t = setInterval(() => { if (document.visibilityState === "visible" || surface === "obs") send("air") }, 30000)
    return () => clearInterval(t)
  }, [ids, surface])
}
