/*
  Embeds for admin-added channels (public.stream_sources): Mux Player links (the standard for
  MAJH-hosted video), YouTube, Twitch, Kick, Facebook.

  - embedSrc() turns a channel/video URL, a saved embed URL, or a pasted <iframe> snippet into a
    player URL, but only for the hosts below. Anything else is refused, so a saved snippet can never
    put arbitrary HTML or script on a public page.
  - Twitch requires `parent=<the page's own domain>`; it is set from the current page, so the embed
    works on majhevents.com, previews and any other domain the site is served from.
*/

const ALLOWED_HOSTS = [
  "www.youtube.com",
  "youtube.com",
  "www.youtube-nocookie.com",
  "player.twitch.tv",
  "clips.twitch.tv",
  "player.kick.com",
  "www.facebook.com",
  // Mux Player links (https://player.mux.com/<playback id>): the standard for MAJH-hosted video.
  "player.mux.com",
]

function currentHost(): string | null {
  return typeof window !== "undefined" ? window.location.hostname : null
}

function fromChannelUrl(url: string, platform?: string | null): string | null {
  const host = currentHost()
  const p = (platform || "").toLowerCase()
  if (p === "youtube" || /youtu\.?be/.test(url)) {
    const videoId = url.match(/(?:v=|youtu\.be\/|\/embed\/|\/live\/)([\w-]{11})/)?.[1]
    if (videoId) return `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1`
    const channelId = url.match(/channel\/(UC[\w-]{22})/)?.[1]
    if (channelId) return `https://www.youtube.com/embed/live_stream?channel=${channelId}&autoplay=1&mute=1`
  }
  if (p === "twitch" || /twitch\.tv/.test(url)) {
    if (!host) return null
    const video = url.match(/video[=/](\d+)/)?.[1]
    if (video) return `https://player.twitch.tv/?video=${video}&parent=${host}&muted=true`
    const channel = url.match(/twitch\.tv\/(\w+)/)?.[1]
    if (channel) return `https://player.twitch.tv/?channel=${channel}&parent=${host}&muted=true`
  }
  if (p === "kick" || /kick\.com/.test(url)) {
    const channel = url.match(/kick\.com\/(\w+)/)?.[1]
    if (channel) return `https://player.kick.com/${channel}`
  }
  return null
}

/** A safe player URL for a source stream, or null if none can be made. */
export function embedSrc(source: {
  embed_url?: string | null
  embed_code?: string | null
  channel_url?: string | null
  platform?: string | null
}): string | null {
  const candidates = [
    source.embed_url,
    source.embed_code?.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1],
  ].filter(Boolean) as string[]

  for (const raw of candidates) {
    try {
      const u = new URL(raw.replace(/&amp;/g, "&"))
      if (u.protocol !== "https:" || !ALLOWED_HOSTS.includes(u.hostname)) continue
      if (u.hostname === "player.twitch.tv" || u.hostname === "clips.twitch.tv") {
        const host = currentHost()
        if (!host) return null
        u.searchParams.delete("parent")
        u.searchParams.append("parent", host)
      }
      return u.toString()
    } catch {
      /* not a URL */
    }
  }
  return source.channel_url ? fromChannelUrl(source.channel_url, source.platform) : null
}
