"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/*
  Switch accounts on this device (founder request 2026-12-22): a personal account and a business account, say, without
  typing passwords each time. Each saved account keeps its own Supabase session on this device only (the same tokens the
  site already keeps in the browser for the signed-in account). Every account stays a separate person: switching signs the
  site in as that account, with its own wallet, businesses and permissions; nothing is shared or merged between them.
  "Add another account" leaves this one saved and signed in on this device only (local sign-out keeps its session valid).
  Shared computer? Use Forget, or Sign Out, which ends the session everywhere.
*/
type Saved = { id: string; email: string; name: string; access_token: string; refresh_token: string; saved_at: number }
const KEY = "majh:accounts:v1"

function load(): Saved[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Saved[] } catch { return [] }
}
function store(list: Saved[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 6))) } catch { /* storage off */ }
}

export function AccountSwitcher({ currentId, currentEmail, currentName }: { currentId: string; currentEmail: string; currentName: string }) {
  const [list, setList] = useState<Saved[]>([])
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function saveCurrent(): Promise<Saved[]> {
    const { data: { session } } = await createClient().auth.getSession()
    const others = load().filter((a) => a.id !== currentId)
    if (!session || session.user.id !== currentId) return others
    const next = [{ id: currentId, email: currentEmail, name: currentName, access_token: session.access_token, refresh_token: session.refresh_token, saved_at: Date.now() }, ...others]
    store(next)
    return next
  }
  useEffect(() => { void saveCurrent().then(setList) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function addAnother() {
    setBusy(true)
    await saveCurrent()
    // local only: this account's saved session stays valid so you can switch back to it
    await createClient().auth.signOut({ scope: "local" })
    window.location.href = "/auth/login?next=/dashboard/profile%23accounts"
  }
  async function switchTo(a: Saved) {
    setBusy(true); setNote(null)
    await saveCurrent()
    const sb = createClient()
    const { data, error } = await sb.auth.setSession({ access_token: a.access_token, refresh_token: a.refresh_token })
    if (error || !data.session || data.session.user.id !== a.id) {
      // the saved session ended (signed out elsewhere, password changed): forget it and say so
      const rest = load().filter((x) => x.id !== a.id); store(rest); setList(rest)
      // put the account we were on back
      const back = load().find((x) => x.id === currentId)
      if (back) await sb.auth.setSession({ access_token: back.access_token, refresh_token: back.refresh_token })
      setBusy(false)
      setNote(`${a.email}'s session on this device has ended. Use “Add another account” to sign in to it again.`)
      return
    }
    window.location.href = "/dashboard"
  }
  function forget(a: Saved) {
    const rest = load().filter((x) => x.id !== a.id); store(rest); setList(rest)
    setNote(`${a.email} is no longer saved on this device.`)
  }

  const others = list.filter((a) => a.id !== currentId)
  return (
    <Card id="accounts">
      <CardHeader>
        <CardTitle className="text-lg">Accounts on this device</CardTitle>
        <CardDescription>Switch between your accounts (for example personal and business) without signing in each time. Each account keeps its own wallet, businesses and permissions; nothing moves between them.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-2 rounded border border-primary/40 bg-primary/5 p-2">
          <span className="flex-1"><b>{currentName}</b> <span className="text-muted-foreground">{currentEmail}</span></span>
          <Badge>Signed in now</Badge>
        </div>
        {others.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
            <span className="flex-1"><b>{a.name}</b> <span className="text-muted-foreground">{a.email}</span></span>
            <Button size="sm" disabled={busy} onClick={() => switchTo(a)}>Switch</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => forget(a)}>Forget</Button>
          </div>
        ))}
        <Button variant="outline" disabled={busy} onClick={addAnother}>Add another account</Button>
        <p className="text-xs text-muted-foreground">Saved accounts stay on this device only. On a shared computer, Forget them or use Sign Out when you leave.</p>
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}

export function MyBusinesses({ rows }: { rows: Array<{ tenant_id: string; name: string; slug: string; role: string }> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Businesses you act for</CardTitle>
        <CardDescription>Your role in each business. Money, stock and records always belong to one business; what you can see and do in each follows your role there.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {rows.length === 0 && <p className="text-muted-foreground">None: this is a personal account. A business owner can add you to their team.</p>}
        {rows.filter((r) => r.role !== "platform").map((r) => (
          <div key={r.tenant_id} className="flex items-center gap-2"><span className="flex-1">{r.name}</span><Badge variant="secondary">{r.role}</Badge></div>
        ))}
        {rows.some((r) => r.role === "platform") && <p className="pt-1 text-xs text-muted-foreground">As a platform owner/admin you can also open {rows.filter((r) => r.role === "platform").length} other businesses for support and audit.</p>}
      </CardContent>
    </Card>
  )
}
