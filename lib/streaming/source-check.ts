import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { mux } from "@/lib/mux"

/*
  Keeps admin-added sources (public.stream_sources) honest: `is_live` comes from the platform, not from
  whoever added the row. Run by /api/cron/stream-sources-check every 10 minutes.

    YouTube  YOUTUBE_API_KEY (YouTube Data API v3).
             A video ID (11 characters): videos.list, 1 quota unit. Live while liveBroadcastContent = "live".
             A channel ID (UC...): search.list eventType=live, 100 units, so checked at most every 30 minutes
             (48 a day per channel; the free quota is 10,000 units a day).
    Twitch   TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET (an app token, client credentials).
             A channel: Helix /streams?user_login=... A past broadcast (?video=...) is never live.
    Mux      player.mux.com/<playback id>, with the existing Mux token. A live stream's playback ID is live
             while the Mux stream is active; a recording's playback ID (an asset) is a replay, so never
             live (Mux Player links are the standard for MAJH-hosted video).

  A platform whose credentials aren't set is skipped and reported; nothing is guessed.
*/

type Source = {
  id: string
  title: string | null
  platform: string | null
  channel_id: string | null
  channel_url: string | null
  embed_url: string | null
  is_live: boolean | null
  viewer_count: number | null
}

type Verdict = { live: boolean; viewers?: number | null; title?: string | null; thumbnail?: string | null } | "skip"

export type SourceCheckResult = {
  checked: number
  changed: { id: string; title: string | null; is_live: boolean }[]
  skipped: { id: string; title: string | null; reason: string }[]
}

function parse(url: string | null): URL | null {
  if (!url) return null
  try {
    return new URL(url)
  } catch {
    return null
  }
}

function youtubeTarget(s: Source): { video?: string; channel?: string } | null {
  for (const raw of [s.embed_url, s.channel_url]) {
    const u = parse(raw)
    if (!u) continue
    const embed = u.pathname.match(/^\/(?:embed|live|shorts)\/([\w-]{11})/)
    if (embed && embed[1] !== "live_stream") return { video: embed[1] }
    if (u.pathname === "/embed/live_stream" && u.searchParams.get("channel")) return { channel: u.searchParams.get("channel")! }
    if (u.searchParams.get("v")) return { video: u.searchParams.get("v")! }
    if (u.hostname === "youtu.be" && u.pathname.length > 1) return { video: u.pathname.slice(1, 12) }
    const ch = u.pathname.match(/^\/channel\/(UC[\w-]{22})/)
    if (ch) return { channel: ch[1] }
  }
  if (s.channel_id && /^UC[\w-]{22}$/.test(s.channel_id)) return { channel: s.channel_id }
  if (s.channel_id && /^[\w-]{11}$/.test(s.channel_id)) return { video: s.channel_id }
  return null
}

async function checkYouTube(s: Source, now: Date): Promise<Verdict | string> {
  const key = process.env.YOUTUBE_API_KEY?.trim()
  if (!key) return "YOUTUBE_API_KEY is not set"
  const target = youtubeTarget(s)
  if (!target) return "no YouTube video or channel ID in this source"

  if (target.video) {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,liveStreamingDetails&id=${encodeURIComponent(target.video)}&key=${key}`,
      { cache: "no-store" },
    )
    if (!res.ok) return `YouTube answered ${res.status}`
    const item = (await res.json()).items?.[0]
    if (!item) return { live: false, viewers: 0 } // deleted or private
    const live = item.snippet?.liveBroadcastContent === "live"
    return {
      live,
      viewers: live ? Number(item.liveStreamingDetails?.concurrentViewers ?? 0) : 0,
      title: item.snippet?.title ?? null,
      thumbnail: item.snippet?.thumbnails?.high?.url ?? null,
    }
  }

  // Channel searches cost 100 units: only in the first 10 minutes of each half hour.
  if (now.getUTCMinutes() % 30 >= 10) return "skip"
  const res = await fetch(
    `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${encodeURIComponent(target.channel!)}&eventType=live&type=video&maxResults=1&key=${key}`,
    { cache: "no-store" },
  )
  if (!res.ok) return `YouTube answered ${res.status}`
  const item = (await res.json()).items?.[0]
  return item
    ? { live: true, title: item.snippet?.title ?? null, thumbnail: item.snippet?.thumbnails?.high?.url ?? null }
    : { live: false, viewers: 0 }
}

let twitchToken: { value: string; expires: number } | null = null
async function twitchAppToken(id: string, secret: string): Promise<string> {
  if (twitchToken && twitchToken.expires > Date.now() + 60_000) return twitchToken.value
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "client_credentials" }),
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Twitch refused the app credentials (${res.status})`)
  const body = await res.json()
  twitchToken = { value: body.access_token, expires: Date.now() + Number(body.expires_in ?? 3600) * 1000 }
  return twitchToken.value
}

function twitchLogin(s: Source): string | null | "video" {
  for (const raw of [s.embed_url, s.channel_url]) {
    const u = parse(raw)
    if (!u) continue
    if (u.searchParams.get("video") || u.pathname.startsWith("/videos/")) return "video"
    if (u.searchParams.get("channel")) return u.searchParams.get("channel")!.toLowerCase()
    const m = u.hostname.endsWith("twitch.tv") && u.pathname.match(/^\/([A-Za-z0-9_]{3,25})\/?$/)
    if (m) return m[1].toLowerCase()
  }
  return s.channel_id && /^[A-Za-z0-9_]{3,25}$/.test(s.channel_id) ? s.channel_id.toLowerCase() : null
}

async function checkTwitch(s: Source): Promise<Verdict | string> {
  const login = twitchLogin(s)
  if (login === "video") return { live: false, viewers: 0 } // a past broadcast is never live
  if (!login) return "no Twitch channel in this source"
  const id = process.env.TWITCH_CLIENT_ID?.trim()
  const secret = process.env.TWITCH_CLIENT_SECRET?.trim()
  if (!id || !secret) return "TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET are not set"
  const token = await twitchAppToken(id, secret)
  const res = await fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(login)}`, {
    headers: { "Client-Id": id, Authorization: `Bearer ${token}` },
    cache: "no-store",
  })
  if (!res.ok) return `Twitch answered ${res.status}`
  const stream = (await res.json()).data?.[0]
  return stream
    ? {
        live: true,
        viewers: Number(stream.viewer_count ?? 0),
        title: stream.title ?? null,
        thumbnail: typeof stream.thumbnail_url === "string" ? stream.thumbnail_url.replace("{width}", "640").replace("{height}", "360") : null,
      }
    : { live: false, viewers: 0 }
}

async function checkMux(s: Source): Promise<Verdict | string> {
  const u = parse(s.embed_url) ?? parse(s.channel_url)
  const playbackId = u?.hostname === "player.mux.com" ? u.pathname.split("/").filter(Boolean)[0] : null
  if (!playbackId) return "skip"
  if (!process.env.MUX_TOKEN_ID || !process.env.MUX_TOKEN_SECRET) return "MUX_TOKEN_ID / MUX_TOKEN_SECRET are not set"
  const found = await mux.video.playbackIds.retrieve(playbackId)
  // a recording (asset) is a replay, never live: it belongs with replays, not under LIVE NOW
  if (found.object?.type !== "live_stream") return { live: false, viewers: 0 }
  const stream = await mux.video.liveStreams.retrieve(found.object.id)
  return { live: stream.status === "active" }
}

export async function checkStreamSources(now = new Date()): Promise<SourceCheckResult> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from("stream_sources")
    .select("id, title, platform, channel_id, channel_url, embed_url, is_live, viewer_count")
    .eq("is_active", true)
  if (error) throw error

  const result: SourceCheckResult = { checked: 0, changed: [], skipped: [] }
  for (const s of (data ?? []) as Source[]) {
    const host = parse(s.embed_url)?.hostname ?? parse(s.channel_url)?.hostname ?? ""
    let verdict: Verdict | string
    try {
      if (s.platform === "youtube" || /youtube\.com$|youtu\.be$/.test(host)) verdict = await checkYouTube(s, now)
      else if (s.platform === "twitch" || host.endsWith("twitch.tv")) verdict = await checkTwitch(s)
      else if (host === "player.mux.com") verdict = await checkMux(s)
      else verdict = "no live check for this platform"
    } catch (err) {
      verdict = err instanceof Error ? err.message : String(err)
    }
    if (verdict === "skip") continue
    if (typeof verdict === "string") {
      result.skipped.push({ id: s.id, title: s.title, reason: verdict })
      continue
    }
    result.checked++
    const update: Record<string, unknown> = { is_live: verdict.live, updated_at: now.toISOString() }
    if (verdict.viewers !== undefined) update.viewer_count = verdict.viewers ?? 0
    if (verdict.live) {
      update.last_live_at = now.toISOString()
      if (verdict.title) update.stream_title = verdict.title
      if (verdict.thumbnail) update.thumbnail_url = verdict.thumbnail
    }
    const { error: upErr } = await admin.from("stream_sources").update(update).eq("id", s.id)
    if (upErr) {
      result.skipped.push({ id: s.id, title: s.title, reason: upErr.message })
      continue
    }
    if (Boolean(s.is_live) !== verdict.live) result.changed.push({ id: s.id, title: s.title, is_live: verdict.live })
  }
  return result
}
