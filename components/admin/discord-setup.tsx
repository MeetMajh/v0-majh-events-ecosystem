"use client"

import { useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

/* Discord bot status and "Register commands" (POST /api/discord/register, platform admins). */
export function DiscordSetup() {
  const [cfg, setCfg] = useState<{ interactions: boolean; bot: boolean } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch("/api/discord/register").then((r) => r.json()).then(setCfg).catch(() => setCfg(null))
  }, [])

  async function register() {
    setBusy(true)
    setNote(null)
    const res = await fetch("/api/discord/register", { method: "POST" })
    const body = await res.json().catch(() => ({}))
    setNote(body.ok ? `Registered: /${(body.commands as string[]).join(", /")}. Commands can take a few minutes to appear.` : body.error ?? "Failed")
    setBusy(false)
  }

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-labelledby="discord-setup">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="discord-setup" className="font-semibold">
          Discord bot
        </h2>
        <Button size="sm" variant="outline" onClick={register} disabled={busy || !cfg?.bot}>
          {busy ? "Registering…" : "Register bot commands"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant={cfg?.interactions ? "secondary" : "outline"}>Public key {cfg?.interactions ? "set" : "missing"}</Badge>
        <Badge variant={cfg?.bot ? "secondary" : "outline"}>App ID + bot token {cfg?.bot ? "set" : "missing"}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Interactions endpoint for the Discord portal: <code>/api/discord/interactions</code> on this site. Re-register after
        adding a game to the queue.
      </p>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </section>
  )
}
