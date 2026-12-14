"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { EMPTY_STATS, type StreamKind, type StreamStats } from "@/lib/streaming/kinds"

/*
  Views and likes for one stream, kept live.

  - Loads the counts and "do I like this" from GET /api/watch/<kind>/<id>/like.
  - Subscribes to the stream's row in public.stream_stats over Supabase Realtime, so viewers,
    views and likes change on screen the moment anyone's heartbeat or like lands.
  - When `track` is true (a watch page with the video playing), sends a heartbeat to
    /api/watch/<kind>/<id>/view on start and every 30 s while the tab is visible, and a "leave"
    beacon when the page is hidden or closed. The broadcaster's own studio passes track=false.

  The viewer key is a random id kept in this browser (so a returning viewer is one viewer); if the
  browser blocks storage, a per-page id is used instead.
*/

const BEAT_MS = 30_000

function viewerKey(): string {
  const fresh = () =>
    (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
    ).replace(/[^A-Za-z0-9_-]/g, "")
  try {
    const existing = window.localStorage.getItem("majh_viewer_key")
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing
    const key = fresh()
    window.localStorage.setItem("majh_viewer_key", key)
    return key
  } catch {
    return fresh()
  }
}

export function useStreamEngagement(kind: StreamKind, id: string, { track }: { track: boolean }) {
  const [stats, setStats] = useState<StreamStats>(EMPTY_STATS)
  const [liked, setLiked] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const [likeBusy, setLikeBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyRef = useRef<string | null>(null)
  const base = `/api/watch/${kind}/${id}`

  // Initial counts + live updates.
  useEffect(() => {
    let cancelled = false
    fetch(`${base}/like`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.stats) return
        setStats({ ...EMPTY_STATS, ...d.stats })
        setLiked(!!d.liked)
        setSignedIn(!!d.signedIn)
      })
      .catch(() => undefined)

    const supabase = createClient()
    const channel = supabase
      .channel(`stream-stats:${kind}:${id}-${Math.random().toString(36).slice(2, 10)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stream_stats", filter: `stream_id=eq.${id}` },
        (payload) => {
          const row = payload.new as Partial<StreamStats> & { kind?: string }
          if (row && row.kind === kind) setStats((s) => ({ ...s, ...row }))
        },
      )
      .subscribe()
    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
    }
  }, [base, kind, id])

  // Heartbeats while watching.
  useEffect(() => {
    if (!track) return
    keyRef.current = keyRef.current || viewerKey()
    const key = keyRef.current
    let timer: ReturnType<typeof setInterval> | null = null

    const beat = async () => {
      if (document.visibilityState !== "visible") return
      try {
        const res = await fetch(`${base}/view`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ viewerKey: key, action: "beat" }),
        })
        const d = await res.json().catch(() => ({}))
        if (d?.stats) setStats((s) => ({ ...s, ...d.stats }))
      } catch {
        /* a missed beat is fine; the next one catches up */
      }
    }
    const leave = () => {
      const payload = JSON.stringify({ viewerKey: key, action: "leave" })
      try {
        if (!navigator.sendBeacon?.(`${base}/view`, new Blob([payload], { type: "application/json" }))) {
          void fetch(`${base}/view`, { method: "POST", body: payload, keepalive: true, headers: { "Content-Type": "application/json" } })
        }
      } catch {
        /* closing anyway */
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") void beat()
      else leave()
    }

    void beat()
    timer = setInterval(beat, BEAT_MS)
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", leave)
    return () => {
      if (timer) clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", leave)
      leave()
    }
  }, [track, base])

  const toggleLike = useCallback(async () => {
    if (likeBusy) return
    setError(null)
    setLikeBusy(true)
    const next = !liked
    setLiked(next)
    try {
      const res = await fetch(`${base}/like`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ like: next }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setLiked(!next)
        setError(res.status === 401 ? "Sign in to like streams" : d?.error || "Could not save your like")
      } else if (d?.stats) {
        setStats((s) => ({ ...s, ...d.stats }))
      }
    } catch {
      setLiked(!next)
      setError("Could not save your like")
    } finally {
      setLikeBusy(false)
    }
  }, [base, liked, likeBusy])

  return { stats, liked, signedIn, toggleLike, likeBusy, error }
}
