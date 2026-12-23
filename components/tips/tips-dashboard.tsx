"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Copy } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { createClient } from "@/lib/supabase/client"
import { TIP_STATUS, tipReason, usd } from "@/lib/tips"

type Received = { id: string; number: string; from: string | null; amount_cents: number; card_fee_cents: number; platform_fee_cents: number
  net_cents: number | null; method: string; status: string; message: string | null; paid_at: string | null; release_at: string | null }
type Sent = { id: string; number: string; to: string | null; amount_cents: number; method: string; status: string; message: string | null; created_at: string }
type MyTips = { ok: boolean; reason?: string; paused?: boolean; wallet_on?: boolean; card_on?: boolean; profile: { enabled: boolean; thanks: string | null } | null; eligible: boolean; eligibility: string | null
  received: Received[]; sent: Sent[]; totals: { available_cents: number; held_cents: number; reversed_cents: number; count: number } }

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "")

/* /dashboard/tips (migration 211): turn tips on, the thank-you line, the share link, and every tip received and sent. */
export function TipsDashboard({ userId, origin }: { userId: string; origin: string }) {
  const [data, setData] = useState<MyTips | null>(null)
  const [thanks, setThanks] = useState("")
  const [dob, setDob] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data: d } = await createClient().rpc("my_tips")
    const t = d as MyTips
    setData(t)
    setThanks(t?.profile?.thanks ?? "")
  }, [])
  useEffect(() => { void load() }, [load])

  if (!data) return <p className="text-sm text-muted-foreground">Loading your tips…</p>
  const enabled = !!data.profile?.enabled
  const link = `${origin}/tip/${userId}`

  const save = async (on: boolean) => {
    setBusy(true)
    const { data: r } = await createClient().rpc("tip_profile_set", { p_enabled: on, p_thanks: thanks || null })
    setBusy(false)
    const res = r as { ok: boolean; reason?: string } | null
    if (!res?.ok) { toast.error(tipReason(res?.reason)); return }
    toast.success(on ? (data.paused ? "Saved. Tips will reach you once they are back on MAJH." : "Tips are on") : "Tips are off")
    void load()
  }
  const saveBirthday = async () => {
    setBusy(true)
    const { data: r } = await createClient().rpc("set_my_birthday", { p_date: dob })
    setBusy(false)
    const res = r as { ok: boolean; reason?: string } | null
    if (res?.reason === "invalid_date") toast.error("That date doesn't look right.")
    else if (res?.reason === "already_set") toast.error("Your birthday is already on file. Support can correct it.")
    else toast.success("Birthday saved")
    void load()
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Accept tips</CardTitle>
          <CardDescription>Viewers tip you from their MAJH wallet or by card. MAJH takes nothing. Wallet tips arrive at once; card tips are held for payout for a few days in case the card holder&apos;s bank takes the money back.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {data.paused && (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
              Tips are paused on MAJH for now while our payment partner reviews them. You can switch tips on and set your thank-you line now;
              nobody can send a tip until they come back.
            </p>
          )}
          {data.eligibility === "needs_birthday" ? (
            <div className="space-y-2">
              <p>Tips are for adults (18+). Add your birthday first; it can only be set once.</p>
              <div className="flex gap-2"><Input type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="max-w-48" />
                <Button type="button" disabled={!dob || busy} onClick={saveBirthday}>Save birthday</Button></div>
            </div>
          ) : !data.eligible ? (
            <p className="text-muted-foreground">{tipReason(data.eligibility)}</p>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <Switch checked={enabled} disabled={busy} onCheckedChange={(v) => void save(v)} id="tips-on" />
                <Label htmlFor="tips-on">{enabled ? "Tips are on" : "Tips are off"}</Label>
              </div>
              <div>
                <Label className="text-xs">Thank-you line shown after someone tips (200 characters, no links)</Label>
                <div className="flex gap-2">
                  <Input maxLength={200} value={thanks} onChange={(e) => setThanks(e.target.value)} placeholder="Thanks for the support!" />
                  <Button type="button" variant="outline" disabled={busy} onClick={() => void save(enabled)}>Save</Button>
                </div>
              </div>
              {enabled && (
                <div>
                  <Label className="text-xs">Your tip link (the Tip button also shows on your streams)</Label>
                  <div className="flex gap-2">
                    <Input readOnly value={link} />
                    <Button type="button" variant="outline" aria-label="Copy tip link"
                            onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success("Link copied")).catch(() => toast.error("Could not copy"))}>
                      <Copy className="h-4 w-4" /></Button>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Tips show as an alert on your active <Link href="/dashboard/boards" className="underline">lower thirds</Link> board.</p>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">In your wallet from tips</p><p className="text-xl font-semibold">{usd(data.totals.available_cents)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Held for payout</p><p className="text-xl font-semibold">{usd(data.totals.held_cents)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Taken back</p><p className="text-xl font-semibold">{usd(data.totals.reversed_cents)}</p></CardContent></Card>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Received</h2>
        {data.received.length === 0 && <p className="text-sm text-muted-foreground">No tips yet.</p>}
        {data.received.map((t) => (
          <div key={t.id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{usd(t.amount_cents)}</span>
              <span className="text-muted-foreground">from {t.from ?? "someone anonymous"} · {t.method === "card" ? "card" : "wallet"} · {t.number}</span>
              <Badge variant={t.status === "reversed" ? "destructive" : t.status === "held" ? "secondary" : "outline"} className="ml-auto">{TIP_STATUS[t.status] ?? t.status}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              You get {usd(t.net_cents)}{t.card_fee_cents ? ` (card fee ${usd(t.card_fee_cents)})` : ""}
              {t.status === "held" && t.release_at ? ` · in your wallet on ${day(t.release_at)}` : ""}{t.paid_at ? ` · ${day(t.paid_at)}` : ""}
            </p>
            {t.message && <p className="mt-1 italic">&ldquo;{t.message}&rdquo;</p>}
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Sent</h2>
        {data.sent.length === 0 && <p className="text-sm text-muted-foreground">You haven&apos;t tipped anyone yet.</p>}
        {data.sent.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <span className="font-medium">{usd(t.amount_cents)}</span>
            <span className="text-muted-foreground">to {t.to ?? "a streamer"} · {t.method} · {t.number} · {day(t.created_at)}</span>
            <Badge variant="outline" className="ml-auto">{t.status === "awaiting_payment" ? "Not paid" : t.status === "reversed" ? "Refunded" : "Sent"}</Badge>
          </div>
        ))}
      </section>
    </div>
  )
}
