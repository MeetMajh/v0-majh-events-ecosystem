"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"

/*
  Optional: link Discord so "match found" can also arrive as a Discord DM (D-030: a notification,
  never a requirement). Needs Discord on in Supabase and "Allow manual linking" (Authentication ->
  Sign In / Providers). Hidden until both work.
*/
export function DiscordLinkButton({ next }: { next: string }) {
  const [enabled, setEnabled] = useState(false)
  const [linked, setLinked] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/auth/providers")
      .then((r) => r.json())
      .then((p: { discord?: boolean }) => setEnabled(Boolean(p.discord)))
      .catch(() => setEnabled(false))
    createClient()
      .auth.getUser()
      .then(({ data }) => setLinked(Boolean(data.user?.identities?.some((i) => i.provider === "discord"))))
  }, [])

  if (!enabled || linked === null) return null
  if (linked) return <span className="self-center text-xs text-muted-foreground">Discord alerts on</span>

  async function link() {
    setError(null)
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`
    const { error } = await createClient().auth.linkIdentity({ provider: "discord", options: { redirectTo } })
    if (error) setError("Discord linking isn't available yet.")
  }
  return (
    <>
      <Button variant="ghost" onClick={link}>
        Also alert me on Discord
      </Button>
      {error && <span className="self-center text-xs text-muted-foreground">{error}</span>}
    </>
  )
}
