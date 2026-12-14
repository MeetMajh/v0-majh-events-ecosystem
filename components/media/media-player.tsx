"use client"

import { useEffect, useState, forwardRef } from "react"
import { Play } from "lucide-react"
import { embedSrc } from "@/lib/streaming/embeds"

/*
  One player for every uploaded item: YouTube / Twitch / Kick / Mux links play in their own
  allow-listed embed (lib/streaming/embeds.ts); a file in our storage plays in <video>.
  A YouTube link pasted as video_url used to be put in <video src>, which can't play it.
*/

export type PlayableMedia = {
  embed_url?: string | null
  video_url?: string | null
  url?: string | null
  source_type?: string | null
  thumbnail_url?: string | null
  title?: string | null
}

const STREAMING_HOST = /youtu\.?be|twitch\.tv|kick\.com|player\.mux\.com|facebook\.com/i

export function mediaEmbed(media: PlayableMedia): string | null {
  const link = media.embed_url || media.video_url || media.url || ""
  if (!media.embed_url && !STREAMING_HOST.test(link)) return null
  return embedSrc({ embed_url: media.embed_url, channel_url: media.video_url || media.url, platform: media.source_type })
}

export const MediaPlayer = forwardRef<HTMLVideoElement, {
  media: PlayableMedia
  autoPlay?: boolean
  muted?: boolean
  loop?: boolean
  controls?: boolean
  className?: string
  fit?: "contain" | "cover"
}>(function MediaPlayer({ media, autoPlay = false, muted = false, loop = false, controls = true, className, fit = "contain" }, ref) {
  // embedSrc needs the page's host (Twitch parent), so work it out after mount.
  const [embed, setEmbed] = useState<string | null | undefined>(undefined)
  useEffect(() => { setEmbed(mediaEmbed(media)) }, [media.embed_url, media.video_url, media.url, media.source_type])

  const file = media.video_url || media.url
  if (embed === undefined) return <div className={className} />

  if (embed) {
    let src = embed
    // the embed helper starts muted/autoplay; honour the caller instead
    if (!autoPlay) src = src.replace(/([?&])autoplay=1&?/, "$1").replace(/[?&]$/, "")
    if (!muted) src = src.replace(/([?&])mute=1&?/, "$1").replace(/[?&]$/, "")
    return (
      <iframe
        src={src}
        title={media.title || "Video"}
        className={className}
        allowFullScreen
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
      />
    )
  }

  if (file) {
    return (
      <video
        ref={ref}
        src={file}
        poster={media.thumbnail_url || undefined}
        controls={controls}
        autoPlay={autoPlay}
        muted={muted}
        loop={loop}
        playsInline
        className={className}
        style={{ objectFit: fit }}
      />
    )
  }

  return (
    <div className={`flex items-center justify-center bg-black text-white/60 ${className ?? ""}`}>
      <div className="text-center text-sm">
        <Play className="mx-auto mb-2 h-10 w-10" />
        This upload has no playable video link. Its owner can edit it to add one.
      </div>
    </div>
  )
})
