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
  display_name: string
  avatar_url: string | null
}

export type MatchRoom = {
  id: string
  status: "ready_check" | "playing" | "completed" | "disputed" | "ended" | "cancelled"
  kind: "spar"
  format_key: string
  format_label: string | null
  ready_deadline: string | null
  started_at: string | null
  ended_at: string | null
  winner_id: string | null
  is_draw: boolean
  end_reason: string | null
  game: { slug: string; name: string; join_method: QueueGame["join_method"]; handle_label: string; handle_help: string | null }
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
    case "sign_in":
      return "Sign in to join."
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
