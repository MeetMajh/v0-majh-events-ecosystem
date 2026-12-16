"use client"

import { useEffect } from "react"

/*
  Keeps a phone or tablet screen on while `active` (live in the Studio, in a match room). Browsers release the lock
  when the page is hidden, so it is asked for again when the page comes back. Where the Screen Wake Lock API is
  missing nothing happens (the screen may dim as usual).
*/
type Sentinel = { release: () => Promise<void> }

export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined") return
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } }
    if (!nav.wakeLock) return
    let lock: Sentinel | null = null
    let cancelled = false
    const ask = async () => {
      try {
        const l = await nav.wakeLock!.request("screen")
        if (cancelled) void l.release()
        else lock = l
      } catch {
        /* refused (battery saver) or not allowed: nothing to do */
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void ask()
    }
    void ask()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      document.removeEventListener("visibilitychange", onVisible)
      void lock?.release().catch(() => undefined)
    }
  }, [active])
}
