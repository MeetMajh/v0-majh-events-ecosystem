"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

/*
  Streaming setup at a glance (platform admins): GET /api/studio/streaming-check checks LiveKit and Mux;
  "Repair replays" (POST {action: "repair_replays"}) saves any OBS recording that Mux has but we don't.
*/
type Check = {
  ok?: boolean
  error?: string
  livekit?: { ok: boolean; host?: string | null; problems: string[] }
  mux?: { ok: boolean; problems: string[] }
}

export function StreamingHealth() {
  const [check, setCheck] = useState<Check | null>(null)
  const [busy, setBusy] = useState<"check" | "repair" | null>(null)
  const [repairNote, setRepairNote] = useState<string | null>(null)

  async function runCheck() {
    setBusy("check")
    try {
      const res = await fetch("/api/studio/streaming-check", { cache: "no-store" })
      setCheck(await res.json())
    } catch {
      setCheck({ error: "Could not reach the check" })
    } finally {
      setBusy(null)
    }
  }

  async function repair() {
    setBusy("repair")
    setRepairNote(null)
    try {
      const res = await fetch("/api/studio/streaming-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "repair_replays" }),
      })
      const body = await res.json()
      if (body.error) setRepairNote(body.error)
      else setRepairNote(`${body.repaired?.length ?? 0} replay(s) saved, ${body.skipped?.length ?? 0} skipped.`)
    } catch {
      setRepairNote("Could not reach the repair")
    } finally {
      setBusy(null)
    }
  }

  const problems = [...(check?.livekit?.problems ?? []), ...(check?.mux?.problems ?? [])]

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-labelledby="streaming-health">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="streaming-health" className="font-semibold">
          Streaming setup
        </h2>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={runCheck} disabled={busy !== null}>
            {busy === "check" ? "Checking…" : "Check LiveKit and Mux"}
          </Button>
          <Button size="sm" variant="outline" onClick={repair} disabled={busy !== null}>
            {busy === "repair" ? "Repairing…" : "Repair replays"}
          </Button>
        </div>
      </div>
      {check && (
        <div className="space-y-2 text-sm">
          {check.error ? (
            <p className="text-destructive">{check.error}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Badge variant={check.livekit?.ok ? "secondary" : "destructive"}>
                LiveKit {check.livekit?.ok ? "OK" : "needs attention"}
              </Badge>
              <Badge variant={check.mux?.ok ? "secondary" : "destructive"}>Mux {check.mux?.ok ? "OK" : "needs attention"}</Badge>
            </div>
          )}
          {problems.length > 0 && (
            <ul className="list-disc pl-5 text-muted-foreground">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {repairNote && <p className="text-sm text-muted-foreground">{repairNote}</p>}
    </section>
  )
}
