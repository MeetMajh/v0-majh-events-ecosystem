"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"

/* Answer a deletion prompt for an archived video (public.media_keep, migration 190): keep it archived longer, or for good. */
export function KeepButtons({ mediaId, foreverOffered, keepDays }: { mediaId: string; foreverOffered: boolean; keepDays: number }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  async function keep(forever: boolean) {
    setBusy(true)
    setNote(null)
    const { data, error } = await createClient().rpc("media_keep", { p_media: mediaId, p_forever: forever })
    const r = data as { ok?: boolean; reason?: string; until?: string } | null
    if (error || !r?.ok) setNote(error?.message ?? (r?.reason === "not_yours" ? "Only its owner or the business's admins can keep it." : r?.reason === "forever_not_yet" ? "Keep forever is offered from the third time." : "Not changed."))
    else { setNote(forever ? "Kept for good." : `Kept until ${new Date(r.until!).toLocaleDateString()}.`); router.refresh() }
    setBusy(false)
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => keep(false)}>Keep archived (+{keepDays} days)</Button>
      {foreverOffered && <Button size="sm" variant="outline" disabled={busy} onClick={() => keep(true)}>Keep forever</Button>}
      <a className="text-xs underline" href={`/api/media/${mediaId}/play?download=1`}>Download</a>
      {note && <span className="text-xs">{note}</span>}
    </span>
  )
}
