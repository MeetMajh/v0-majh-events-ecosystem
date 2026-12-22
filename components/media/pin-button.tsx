"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"

/* Pin keeps a video on Mux whatever its age (public.media_pin, migration 190); it still counts toward the allowance. */
export function PinButton({ mediaId, pinned }: { mediaId: string; pinned: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function toggle() {
    setBusy(true)
    setErr(null)
    const { data, error } = await createClient().rpc("media_pin", { p_media: mediaId, p_pinned: !pinned })
    const res = data as { ok?: boolean; reason?: string } | null
    if (error || !res?.ok) setErr(error?.message ?? (res?.reason === "not_yours" ? "Only its owner or the business's admins can pin it." : "Not changed."))
    else router.refresh()
    setBusy(false)
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant={pinned ? "default" : "outline"} onClick={toggle} disabled={busy}>
        {busy ? "…" : pinned ? "Pinned (unpin)" : "Pin"}
      </Button>
      {err && <span className="text-xs text-destructive">{err}</span>}
    </span>
  )
}
