"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { motion, AnimatePresence } from "framer-motion"
import { ArrowRight, Calendar, Eye, Heart, Play, Radio, Trophy, Video } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { LiveStream } from "@/lib/streaming/kinds"
import { useLiveActivity } from "@/components/live/activity-lists"

/*
  The home page's LIVE NOW strip. Live streams come from /api/live (public.live_now(): studio, OBS and checked
  channels), tournaments running now and everything else from /api/live/activity. When nothing is on air it shows
  the newest videos instead, so the strip always reflects the site. A spotlight rotates through the items every
  6 seconds (pausing while hovered); the lists refresh every 30 seconds, so a new upload or a stream going live
  appears without reloading the page.
*/

type Item = {
  key: string
  live: boolean
  label: string
  title: string
  sub: string
  href: string
  thumbnail: string | null
  stat: string | null
}

const fetcher = (url: string) => fetch(url).then((r) => r.json())

export function LivePulse() {
  const { data: live } = useSWR<{ streams: LiveStream[] }>("/api/live", fetcher, { refreshInterval: 30000 })
  const activity = useLiveActivity()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)

  const { items, liveCount, mode } = useMemo(() => {
    const out: Item[] = []
    for (const s of live?.streams ?? []) {
      out.push({
        key: `s:${s.kind}:${s.id}`, live: true, label: "LIVE",
        title: s.title || `${s.streamer?.display_name ?? "MAJH"} live`,
        sub: [s.streamer?.display_name, s.game?.name].filter(Boolean).join(" · ") || "Live stream",
        href: s.watch_path,
        thumbnail: s.thumbnail_url ?? (s.mux_playback_id ? `https://image.mux.com/${s.mux_playback_id}/thumbnail.jpg` : null),
        stat: s.stats?.viewers_now ? `${s.stats.viewers_now} watching` : null,
      })
    }
    for (const t of activity?.upcoming ?? []) {
      if (t.status !== "in_progress") continue
      out.push({ key: `t:${t.id}`, live: true, label: "LIVE", title: t.name, sub: t.game ? `${t.game} tournament` : "Tournament",
        href: t.href, thumbnail: null, stat: null })
    }
    const liveCount = out.length
    // nothing on air: the newest videos, clips and replays, then what's coming up
    const media = liveCount > 0 ? (activity?.newMedia ?? []).slice(0, 4) : (activity?.newMedia ?? [])
    for (const m of media) {
      out.push({ key: `m:${m.id}`, live: false, label: m.type === "vod" || m.type === "full_match" ? "REPLAY" : "NEW",
        title: m.title, sub: m.game ?? "MAJH video", href: m.href, thumbnail: m.thumbnail, stat: `${m.views} views · ${m.likes} likes` })
    }
    for (const t of (activity?.upcoming ?? []).filter((u) => u.status !== "in_progress").slice(0, 3)) {
      out.push({ key: `u:${t.id}`, live: false, label: "SOON", title: t.name, sub: t.game ?? "Tournament", href: t.href, thumbnail: null,
        stat: t.start ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(t.start)) : null })
    }
    return { items: out, liveCount, mode: liveCount > 0 ? "live" : out.length ? "new" : "empty" }
  }, [live, activity])

  useEffect(() => {
    if (paused || items.length < 2) return
    const t = setInterval(() => setIndex((i) => (i + 1) % items.length), 6000)
    return () => clearInterval(t)
  }, [paused, items.length])
  useEffect(() => {
    if (index >= items.length) setIndex(0)
  }, [items.length, index])

  if (!live && !activity) return null // first load: nothing to show yet, and no fake skeleton

  if (mode === "empty") {
    return (
      <section className="border-b border-border bg-muted/30">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 sm:flex-row">
          <p className="text-sm text-muted-foreground">Nothing on air yet today.</p>
          <div className="flex gap-3 text-sm font-medium">
            <Link href="/play" className="text-primary hover:underline">Find a match</Link>
            <Link href="/esports/tournaments" className="text-primary hover:underline">Tournaments</Link>
            <Link href="/clips" className="text-primary hover:underline">Clips</Link>
          </div>
        </div>
      </section>
    )
  }

  const spot = items[Math.min(index, items.length - 1)]

  return (
    <section className="border-b border-border bg-gradient-to-r from-primary/5 via-background to-primary/5">
      <div className="mx-auto max-w-7xl px-4 py-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
          <div className="flex shrink-0 items-center gap-3">
            {mode === "live" ? (
              <>
                <span className="relative flex h-3 w-3">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
                </span>
                <span className="font-bold text-foreground">LIVE NOW</span>
                <span className="text-sm text-muted-foreground">{liveCount} live</span>
              </>
            ) : (
              <>
                <Video className="h-5 w-5 text-primary" />
                <span className="font-bold text-foreground">NEW ON MAJH</span>
              </>
            )}
          </div>

          {/* Spotlight: rotates every 6 s, pauses on hover */}
          <div className="relative min-h-[68px] flex-1" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
            <AnimatePresence mode="wait">
              {spot && (
                <motion.div key={spot.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
                  <Link href={spot.href} className="flex items-center gap-3 rounded-xl border border-border bg-card/70 p-2 pr-4 transition hover:border-primary/50">
                    <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-muted">
                      {spot.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={spot.thumbnail} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center">
                          {spot.label === "SOON" ? <Calendar className="h-6 w-6 text-muted-foreground/50" />
                            : spot.live && !spot.thumbnail ? <Trophy className="h-6 w-6 text-yellow-500/70" />
                            : <Play className="h-6 w-6 text-muted-foreground/50" />}
                        </div>
                      )}
                      <Badge variant={spot.live ? "destructive" : "secondary"} className="absolute left-1 top-1 px-1.5 py-0 text-[10px]">
                        {spot.live && <Radio className="mr-1 h-2.5 w-2.5" />}{spot.label}
                      </Badge>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-foreground">{spot.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{spot.sub}</p>
                      {spot.stat && (
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          {spot.live ? <Eye className="h-3 w-3" /> : spot.label === "SOON" ? <Calendar className="h-3 w-3" /> : <Heart className="h-3 w-3" />}
                          {spot.stat}
                        </p>
                      )}
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>
            {items.length > 1 && (
              <div className="mt-2 flex justify-center gap-1.5 lg:justify-start">
                {items.map((it, i) => (
                  <button
                    key={it.key}
                    type="button"
                    aria-label={`Show ${it.title}`}
                    onClick={() => setIndex(i)}
                    className={cn("h-1.5 rounded-full transition-all", i === index ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60")}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="flex shrink-0 gap-4 text-sm font-medium">
            <Link href="/live" className="flex items-center gap-1 text-primary hover:underline">Live hub <ArrowRight className="h-4 w-4" /></Link>
            <Link href="/clips" className="text-primary hover:underline">All videos</Link>
          </div>
        </div>
      </div>
    </section>
  )
}
