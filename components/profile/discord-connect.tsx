"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { MessageSquare } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"

/*
  Optional: connect Discord to this MAJH account (migration 172). Then tournament pings reach you in Discord, and
  what you type in a ticket thread or press there counts as you on MAJH. Disconnect any time.
*/
export function DiscordConnect({ linked, ready }: { linked: { discord_username: string | null } | null; ready: boolean }) {
  const router = useRouter()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("discord")
    const msg: Record<string, [string, boolean]> = {
      linked: ["Discord connected.", true], cancelled: ["Discord sign-in was cancelled.", false], failed: ["Discord sign-in failed. Try again.", false],
      expired: ["That sign-in link expired. Try again.", false], discord_used_elsewhere: ["That Discord account is connected to another MAJH account.", false],
      not_set_up: ["Discord connection isn't switched on yet on MAJH. Try again later.", false], signed_out: ["Sign in again, then connect.", false],
    }
    if (q && msg[q]) toast({ title: msg[q][0], variant: msg[q][1] ? "default" : "destructive" })
  }, [toast])

  return (
    <div id="discord" className="scroll-mt-24 rounded-lg border border-border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground"><MessageSquare className="h-5 w-5" /> Discord</h3>
          <p className="max-w-xl text-sm text-muted-foreground">
            {linked
              ? <>Connected as <strong>{linked.discord_username ?? "your Discord account"}</strong>. Tournament pings reach you in Discord, and what you type in a ticket thread there is saved to the ticket here.</>
              : "Optional. Connect Discord to get your pairings and ticket replies there, and answer staff from Discord. Everything still works without it."}
          </p>
        </div>
        {linked ? (
          <Button variant="outline" disabled={busy} onClick={async () => {
            setBusy(true)
            await fetch("/api/discord/link", { method: "DELETE" })
            setBusy(false)
            toast({ title: "Discord disconnected." })
            router.refresh()
          }}>Disconnect</Button>
        ) : ready ? (
          <Button asChild><a href="/api/discord/oauth/start?mode=link&back=/dashboard/profile">Connect Discord</a></Button>
        ) : (
          <p className="text-sm text-muted-foreground">Coming soon: Discord connection isn't switched on yet.</p>
        )}
      </div>
    </div>
  )
}
