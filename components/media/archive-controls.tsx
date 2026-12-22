"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"

/*
  Platform admins (migration 191): check the R2 keys and run the archive sweep now. The hourly cron runs the same sweep;
  nothing moves while the switchboard's "Video archive" switch is off.
*/
export function ArchiveControls({ running }: { running: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  async function act(action: "r2_check" | "archive_now") {
    setBusy(action)
    setNote(null)
    const r = await fetch("/api/admin/media-storage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) })
    const j = await r.json().catch(() => ({}))
    if (action === "r2_check") setNote(j.ok ? `R2 works. ${j.detail}` : `R2 problem: ${j.detail ?? j.error ?? "no answer"}`)
    else if (!r.ok) setNote(j.error ?? "The sweep failed.")
    else if (!j.running) setNote(j.reason === "r2_not_configured" ? "R2 keys are missing in Vercel." : "The archive switch is off, so nothing moved.")
    else {
      const steps = (j.done ?? []) as Array<{ step: string; note?: string }>
      const failed = steps.filter((s) => s.note)
      setNote(steps.length === 0 ? "Nothing is due right now." : `${steps.length - failed.length} step(s) done${failed.length ? `; ${failed.length} need a look: ${failed.map((f) => f.note).join("; ").slice(0, 300)}` : ""}${j.skipped ? `; ${j.skipped} left for the next run` : ""}.`)
    }
    setBusy(null)
    router.refresh()
  }
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act("r2_check")}>{busy === "r2_check" ? "Checking…" : "Check R2 keys"}</Button>
        <Button size="sm" variant="outline" disabled={busy !== null || !running} onClick={() => act("archive_now")}>{busy === "archive_now" ? "Running…" : "Run archive now"}</Button>
        <Button asChild size="sm" variant="ghost"><Link href="/dashboard/admin/switchboard">{running ? "Archive switch: on" : "Turn the archive on (switchboard)"}</Link></Button>
      </div>
      {note && <p>{note}</p>}
    </div>
  )
}
