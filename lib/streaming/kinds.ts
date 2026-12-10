/*
  The three kinds of stream on MAJH, and the one place that knows where each is watched.

    studio  public.stream_sessions  browser studio (/dashboard/studio), LiveKit
    obs     public.user_streams     OBS or any encoder (/dashboard/stream), Mux; also its replay
    source  public.stream_sources   admin-added YouTube / Twitch / Kick channels

  Every link to a stream goes through watchPath(); pages never build these paths themselves.
  The database names the same kinds (migration 134: stream_stats, stream_view_sessions,
  stream_likes, live_now()).
*/

export const STREAM_KINDS = ["studio", "obs", "source"] as const
export type StreamKind = (typeof STREAM_KINDS)[number]

export function isStreamKind(v: unknown): v is StreamKind {
  return typeof v === "string" && (STREAM_KINDS as readonly string[]).includes(v)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v)
}

/** Where a stream is watched on majhevents.com. */
export function watchPath(kind: StreamKind, id: string): string {
  switch (kind) {
    case "studio":
      return `/watch/${id}`
    case "obs":
      return `/watch/live/${id}`
    case "source":
      return `/watch/stream/${id}`
  }
}

/** Absolute link for sharing. Uses the page's own origin in the browser, the configured site URL on the server. */
export function watchUrl(kind: StreamKind, id: string): string {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || ""
  return `${origin}${watchPath(kind, id)}`
}

export type StreamStats = {
  viewers_now: number
  peak_viewers: number
  unique_viewers: number
  total_views: number
  watch_seconds: number
  likes: number
}

export const EMPTY_STATS: StreamStats = {
  viewers_now: 0,
  peak_viewers: 0,
  unique_viewers: 0,
  total_views: 0,
  watch_seconds: 0,
  likes: 0,
}

/** One live stream as /api/live returns it (shape from public.live_now()). */
export type LiveStream = {
  kind: StreamKind
  id: string
  title: string | null
  description: string | null
  started_at: string | null
  thumbnail_url: string | null
  platform: string | null
  embed_url: string | null
  channel_url: string | null
  mux_playback_id: string | null
  is_featured: boolean
  platform_viewers: number | null
  streamer: { id: string; display_name: string; avatar_url: string | null } | null
  game: { id: string; name: string; icon_url: string | null } | null
  stats: StreamStats
  watch_path: string
}
