// Shapes returned by the open-queue functions (migration 138). The database is the source of truth.

export type QueueFormat = { key: string; label: string }

export type QueueGame = {
  slug: string
  name: string
  join_method: "direct_challenge" | "lobby_code" | "gamertag" | "in_person"
  handle_label: string
  handle_example: string | null
  handle_help: string | null
  formats: QueueFormat[]
  platforms: string[]
  waiting: number
  waiting_by_format: Record<string, number>
  playing: number
}

export type QueueState = {
  signed_in: boolean
  age_block?: "needs_birthday" | "under_13" | null
  entry?: {
    id: string
    status: "waiting" | "matched"
    format_key: string
    platform: string | null
    created_at: string
    game: { slug: string; name: string }
  } | null
  room_id?: string | null
  handles?: Record<string, string>
}

export type RoomPlayer = {
  user_id: string
  seat: number
  platform: string | null
  handle: string | null
  ready: boolean
  reported: boolean
  report: "win" | "loss" | "draw" | null
  left: boolean
  rematch?: boolean
  display_name: string
  avatar_url: string | null
}

export type MatchRoom = {
  id: string
  status: "ready_check" | "playing" | "completed" | "disputed" | "ended" | "cancelled"
  kind: "spar" | "tournament" | "friend"
  format_key: string
  /** friend rooms (migration 175): the invite code, shown to the two players */
  invite_code?: string | null
  /** friends rooms: 2, 3 or 4 seats (migration 186) */
  max_players?: number
  format_label: string | null
  ready_deadline: string | null
  /** tournament rooms: when the no-show rule awards the match (D-038) */
  no_show_at?: string | null
  started_at: string | null
  ended_at: string | null
  winner_id: string | null
  is_draw: boolean
  end_reason: string | null
  rematch_of?: string | null
  rematch_room_id?: string | null
  h2h?: { played: number; wins: number; losses: number; draws: number } | null
  game: { slug: string; name: string; join_method: QueueGame["join_method"]; handle_label: string; handle_help: string | null }
  /** tournament rooms (migration 158-159) */
  tournament?: {
    id: string; slug: string; name: string; match_id: string; round: number | null; table: number | null
    match_status: string; player1_wins: number | null; player2_wins: number | null; draws: number | null
    agreement: string | null; no_show_minutes: number
  } | null
  me: string
  players: RoomPlayer[]
}

export type RoomMessage = { id: number; user_id: string | null; body: string; created_at: string }

/** Plain-language answer for a refusal reason from queue_join / set_* functions. */
export function reasonText(reason?: string | null, extra?: { handle_label?: string; example?: string }): string {
  switch (reason) {
    case "switched_off":
    case "cap_reached":
      return "The queue is paused right now. Try again soon."
    case "needs_birthday":
      return "Add your date of birth to play (the queue is 13+)."
    case "under_13":
      return "The casual queue is for players 13 and older."
    case "needs_handle":
      return `Add your ${extra?.handle_label ?? "game ID"} first.`
    case "bad_handle":
      return `That doesn't look right${extra?.example ? ` (example: ${extra.example})` : ""}.`
    case "unknown_format":
      return "Pick a format."
    case "choose_platform":
      return "Pick your platform."
    case "already_set":
      return "Your date of birth is already on file. Contact support to change it."
    case "invalid_date":
      return "That date isn't valid."
    case "slow_down":
      return "Slow down a little."
    case "not_finished":
      return "A rematch can be offered once this match is over."
    case "busy":
      return "One of you is already in another match."
    case "blocked":
      return "A rematch isn't possible with this player."
    case "opponent_left":
      return "The other player has left the room, so a rematch can't start. Send them a new invite instead."
    case "sign_in":
    case "sign_in_required":
      return "Sign in to join."
    case "pick_game":
      return "Pick the game you're playing."
    case "unknown_game":
      return "That game isn't on MAJH."
    case "not_found":
      return "That invite link doesn't exist. Check it was copied in full."
    case "full":
      return "This room is already full."
    case "not_host":
      return "Only the player who made the room can start it early."
    case "need_two":
      return "At least two players are needed to start."
    case "not_all_ready":
      return "Everyone in the room has to press Ready first."
    case "you_left":
      return "You left this room, so you can't start a rematch from it."
    case "bad_size":
      return "A friends room is for 2, 3 or 4 players."
    case "expired":
      return "This invite has expired (links last 24 hours). Ask your friend for a new one."
    case "closed":
      return "This room has closed. Ask your friend for a new link."
    case "video_rooms_paused":
      return "Video is paused on MAJH right now; you can still chat and report here."
    default:
      return "Something went wrong. Try again."
  }
}

/** UTM and campaign fields from the landing URL (D-030: every link carries its source). */
export function sourceFromUrl(params: URLSearchParams, referrer?: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of params.entries()) {
    if (/^(utm_[a-z]+|ref|campaign|creator|code)$/.test(k) && v) out[k] = v.slice(0, 120)
  }
  if (referrer) {
    try {
      const host = new URL(referrer).hostname
      if (host && typeof window !== "undefined" && host !== window.location.hostname) out.referrer = host
    } catch {
      /* not a URL */
    }
  }
  return out
}

export type SparHistory = {
  signed_in: boolean
  totals?: { played: number; wins: number; losses: number; draws: number; disputed: number }
  by_game?: { slug: string; name: string; played: number; wins: number; losses: number; draws: number }[]
  head_to_head?: {
    opponent_id: string
    name: string
    handle: string | null
    played: number
    wins: number
    losses: number
    draws: number
    last_played: string
    blocked: boolean
  }[]
  recent?: {
    room_id: string
    game_slug: string
    game_name: string
    format_label: string | null
    opponent_id: string
    opponent_name: string
    opponent_handle: string | null
    result: "win" | "loss" | "draw" | null
    status: string
    at: string
  }[]
}

/** "2-1" or "2-1-1" (wins-losses[-draws]). */
export function recordText(r: { wins: number; losses: number; draws: number }) {
  return `${r.wins}-${r.losses}${r.draws ? `-${r.draws}` : ""}`
}
