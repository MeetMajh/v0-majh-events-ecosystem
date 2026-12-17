"use client"

import { useCallback, useEffect, useState } from "react"

/*
  The MAJH app's native screen sharing (mobile/plugins/screen-broadcast), reached through the Capacitor bridge the
  app injects into majhevents.com. In a normal browser `nativeScreen()` is null and nothing here shows.

  start(roomName): asks /api/livekit/token for a screen-only pass for that room (device "screen"; only someone who may
  publish there gets one), then the app asks the system (Android "Start recording or casting?", iOS "Start Broadcast")
  and shares the whole screen, games included, as the person's screen participant.
*/
export type AppProblem = { kind: "load_error" | "http_error" | "renderer_gone"; url: string; code: number; detail: string; at: number }
type Listener = { remove: () => Promise<void> }
type ScreenBroadcast = {
  start(o: { url: string; token: string; heartbeatUrl?: string }): Promise<{ sharing: boolean }>
  floatNow?(): Promise<{ floating: boolean }>
  stop(): Promise<{ sharing: boolean }>
  status(): Promise<{ sharing: boolean; platform?: string }>
  lastProblem?(): Promise<{ problem?: AppProblem }>
  // the raw bridge object (window.Capacitor.Plugins) returns the handle itself, not a promise: accept both
  addListener(event: "stateChange", cb: (e: { sharing: boolean; reason?: string }) => void): Promise<Listener> | Listener
  addListener(event: "pipChange", cb: (e: { pip: boolean }) => void): Promise<Listener> | Listener
}

export function nativeScreen(): ScreenBroadcast | null {
  if (typeof window === "undefined") return null
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor
  if (!cap?.isNativePlatform?.()) return null
  return (cap.Plugins?.ScreenBroadcast as ScreenBroadcast | undefined) ?? null
}

export function useNativeScreenShare(roomName: string | null) {
  const [available, setAvailable] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const plugin = nativeScreen()
    if (!plugin) return
    setAvailable(true)
    let sub: Listener | null = null
    let gone = false
    try {
      Promise.resolve(plugin.status()).then((s) => { if (!gone) setSharing(!!s?.sharing) }).catch(() => undefined)
      Promise.resolve(plugin.addListener("stateChange", (e) => setSharing(!!e?.sharing)))
        .then((l) => { if (gone) void l?.remove?.(); else sub = l })
        .catch(() => undefined)
    } catch {
      // an older app without this plugin method: sharing still works, the button just won't follow outside stops
    }
    return () => {
      gone = true
      try { void sub?.remove?.() } catch { /* already gone */ }
    }
  }, [])

  const start = useCallback(async () => {
    const plugin = nativeScreen()
    if (!plugin || !roomName) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/livekit/token", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomName, device: "screen" }),
      })
      const pass = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(pass.error ?? "Couldn't get a pass to share your screen here.")
      // a Studio stream is kept live by the app itself while the Studio page is behind the game
      const heartbeatUrl = roomName.startsWith("majh-") ? `${window.location.origin}/api/studio/screen-heartbeat` : undefined
      await plugin.start({ url: pass.url, token: pass.token, heartbeatUrl })
      setSharing(true)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // the person pressed Cancel on the system sheet: not an error worth showing
      if (!/cancel|wasn't allowed/i.test(msg)) setError(msg)
    } finally {
      setBusy(false)
    }
  }, [roomName])

  const stop = useCallback(async () => {
    await nativeScreen()?.stop().catch(() => undefined)
    setSharing(false)
  }, [])

  const floatNow = useCallback(async () => {
    await nativeScreen()?.floatNow?.().catch(() => undefined)
  }, [])

  return { available, sharing, busy, error, start, stop, floatNow }
}

/*
  True while the MAJH app is floating over another app (Android picture-in-picture while sharing the screen): the
  page is then a small window, and the room and Studio show a compact view (who's here, the latest chat).
*/
export function usePipMode() {
  const [pip, setPip] = useState(false)
  useEffect(() => {
    const plugin = nativeScreen()
    if (!plugin) return
    let told = false
    let sub: Listener | null = null
    let gone = false
    // app 12+: Android says exactly when MAJH becomes the small window
    try {
      Promise.resolve(plugin.addListener("pipChange", (e) => { told = true; setPip(!!e?.pip) }))
        .then((l) => { if (gone) void l?.remove?.(); else sub = l })
        .catch(() => undefined)
    } catch { /* older app */ }
    // older apps: guess from the window size (a picture-in-picture window is small in both directions)
    const check = () => { if (!told) setPip(window.innerWidth <= 340 && window.innerHeight <= 640) }
    check()
    window.addEventListener("resize", check)
    return () => {
      gone = true
      window.removeEventListener("resize", check)
      try { void sub?.remove?.() } catch { /* already gone */ }
    }
  }, [])
  return pip
}
