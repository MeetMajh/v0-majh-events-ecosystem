"use client"

import { useEffect, useState } from "react"

/*
  The viewers' chat of a MAJH Studio stream, for the host: read from /api/studio/chat/<session> every 5 seconds.
  `compact` is the small window the MAJH app floats over a game (picture-in-picture): the latest few lines only.
*/
type Msg = { id: string; message: string; created_at: string; user?: { first_name?: string | null; last_name?: string | null } | null }

export function StudioChatFeed({ sessionId, compact = false }: { sessionId: string; compact?: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [error, setError] = useState(false)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const r = await fetch(`/api/studio/chat/${sessionId}`, { cache: "no-store" })
        const j = await r.json()
        if (alive) { setMsgs((j?.data as Msg[] | undefined) ?? []); setError(!r.ok) }
      } catch {
        if (alive) setError(true)
      }
    }
    void load()
    const t = setInterval(load, 5000)
    return () => { alive = false; clearInterval(t) }
  }, [sessionId])
  const shown = compact ? msgs.slice(-5) : msgs.slice(-50)
  const name = (m: Msg) => [m.user?.first_name, m.user?.last_name].filter(Boolean).join(" ") || "Viewer"
  return (
    <div className={compact ? "space-y-1 text-xs" : "max-h-72 space-y-1.5 overflow-y-auto text-sm"}>
      {shown.length === 0 && <p className="text-muted-foreground">{error ? "Chat couldn't load; trying again." : "No chat yet. Viewers' messages show here."}</p>}
      {shown.map((m) => (
        <p key={m.id} className="break-words"><span className="font-medium">{name(m)}: </span>{m.message}</p>
      ))}
    </div>
  )
}
