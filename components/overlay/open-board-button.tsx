"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { callRpc } from "@/lib/overlay-boards"

/*
  Opens (or reopens) the lower-third board of a tournament match, play room or Studio stream and goes to its controller.
  overlay_board_open checks who may: organisers/TOs and the match's players; room players; the stream's host.
*/
export function OpenBoardButton({ kind, refId, format, label = "Lower thirds", variant = "outline", size = "sm" }: {
  kind: "tournament_match" | "room" | "stream_session"
  refId: string
  format?: string | null
  label?: string
  variant?: "outline" | "default" | "secondary" | "ghost"
  size?: "sm" | "default"
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" variant={variant} size={size} disabled={busy} onClick={async () => {
        setBusy(true); setError(null)
        const r = await callRpc("overlay_board_open", { p_kind: kind, p_ref: refId, p_format: format ?? null, p_title: null })
        if (!r.ok) { setBusy(false); setError(r.error!); return }
        router.push(`/dashboard/boards/${r.data?.board_id}`)
      }}>{busy ? "Opening…" : label}</Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  )
}
