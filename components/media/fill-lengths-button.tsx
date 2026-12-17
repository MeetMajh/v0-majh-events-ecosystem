"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"

/** Platform admins: ask Mux now for the length of every stored video that has none (the cron also does it every 10 min). */
export function FillLengthsButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  return (
    <div className="space-y-1">
      <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
        setBusy(true)
        const r = await fetch("/api/admin/media-storage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "fill_lengths" }) })
        const j = await r.json().catch(() => ({}))
        setNote(r.ok ? `Filled ${j.filled?.length ?? 0}; ${j.skipped?.length ?? 0} Mux couldn't answer for.` : j.error ?? "Couldn't ask Mux.")
        setBusy(false)
        router.refresh()
      }}>{busy ? "Asking Mux…" : "Ask Mux now"}</Button>
      {note && <p>{note}</p>}
    </div>
  )
}
