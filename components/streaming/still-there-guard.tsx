"use client"

import { useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useStreamEngagement } from "@/lib/streaming/use-engagement"
import { Button } from "@/components/ui/button"

/*
  "Still streaming?" for a live MAJH Studio stream (migration 188). After `idle_minutes` with nobody watching, no viewer
  chat and no touch on the Studio, it asks; with no answer in `grace_seconds` it ends the stream (onEnd), so a stream left
  running overnight stops costing recording and storage. The numbers come from public.studio_guard_settings() (platform
  default, a business can set its own; 0 minutes = never ask). It shows over the compact floating window too.
*/
export function StillThereGuard({ sessionId, onEnd }: { sessionId: string; onEnd: () => void | Promise<void> }) {
  const [settings, setSettings] = useState<{ idle_minutes: number; grace_seconds: number } | null>(null)
  const { stats } = useStreamEngagement("studio", sessionId, { track: false })
  const lastActive = useRef(Date.now())
  const lastChat = useRef<string | null>(null)
  const [asking, setAsking] = useState<number | null>(null) // seconds left
  const ended = useRef(false)
  const endRef = useRef(onEnd)
  endRef.current = onEnd

  useEffect(() => {
    void createClient().rpc("studio_guard_settings").then(({ data }) => {
      if (data) setSettings(data as { idle_minutes: number; grace_seconds: number })
    })
  }, [])

  // somebody watching counts as activity
  useEffect(() => { if (stats.viewers_now > 0) lastActive.current = Date.now() }, [stats.viewers_now])

  // a touch or key on the Studio counts as activity
  useEffect(() => {
    const bump = () => { lastActive.current = Date.now() }
    window.addEventListener("pointerdown", bump)
    window.addEventListener("keydown", bump)
    return () => { window.removeEventListener("pointerdown", bump); window.removeEventListener("keydown", bump) }
  }, [])

  // a new viewer chat message counts as activity
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/studio/chat/${sessionId}`, { cache: "no-store" })
        const j = await r.json()
        const last = (j?.data as { id: string }[] | undefined)?.at(-1)?.id ?? null
        if (last && last !== lastChat.current) {
          if (lastChat.current !== null) lastActive.current = Date.now()
          lastChat.current = last
        }
      } catch { /* try again next time */ }
    }, 30_000)
    return () => clearInterval(t)
  }, [sessionId])

  // the clock
  useEffect(() => {
    if (!settings || settings.idle_minutes <= 0) return
    const t = setInterval(() => {
      const idleMs = Date.now() - lastActive.current
      setAsking((left) => {
        if (left === null) return idleMs >= settings.idle_minutes * 60_000 ? settings.grace_seconds : null
        if (left <= 1) {
          if (!ended.current) { ended.current = true; void endRef.current() }
          return 0
        }
        return left - 1
      })
    }, 1000)
    return () => clearInterval(t)
  }, [settings])

  if (asking === null || !settings) return null
  const m = Math.floor(asking / 60)
  const s = String(asking % 60).padStart(2, "0")
  return (
    <div role="alertdialog" aria-label="Still streaming?" className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-sm space-y-3 rounded-lg border bg-background p-4 text-center">
        <p className="text-lg font-semibold">Still streaming?</p>
        <p className="text-sm text-muted-foreground">
          Nobody has watched or chatted for {settings.idle_minutes} minutes. The stream ends in {m}:{s} unless you keep it going.
        </p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => { lastActive.current = Date.now(); setAsking(null) }}>Keep streaming</Button>
          <Button variant="outline" onClick={() => { if (!ended.current) { ended.current = true; void endRef.current() } }}>End now</Button>
        </div>
      </div>
    </div>
  )
}
