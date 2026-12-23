"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { HandCoins } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { createClient } from "@/lib/supabase/client"
import { tipReason, usd, type TipProfile, type TipQuote } from "@/lib/tips"
import { cn } from "@/lib/utils"

const PRESETS = [200, 500, 1000, 2000]

/*
  The tip form (migration 211). Shows, before paying, exactly what the recipient gets: the whole tip from a wallet, or the
  tip less an estimated card fee by card (the real fee comes from the card processor). MAJH takes nothing.
*/
export function TipForm({ profile, boardId, onDone }: { profile: TipProfile; boardId?: string | null; onDone?: () => void }) {
  const path = usePathname()
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [amount, setAmount] = useState(500)
  const [custom, setCustom] = useState("")
  const [method, setMethod] = useState<"wallet" | "card">(profile.wallet_on === false && profile.card_on !== false ? "card" : "wallet")
  const [message, setMessage] = useState("")
  const [anonymous, setAnonymous] = useState(false)
  const [quote, setQuote] = useState<TipQuote | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => { createClient().auth.getUser().then(({ data }) => setSignedIn(!!data.user)) }, [])
  useEffect(() => {
    if (!signedIn || !profile.accepts) return
    const t = setTimeout(async () => {
      const { data } = await createClient().rpc("tip_quote", { p_recipient: profile.user_id, p_amount_cents: amount, p_method: method })
      setQuote(data as TipQuote)
    }, 250)
    return () => clearTimeout(t)
  }, [amount, method, signedIn, profile])

  if (!profile.accepts) return <p className="text-sm text-muted-foreground">{tipReason(profile.reason)}</p>
  if (signedIn === false) {
    return (
      <div className="space-y-2 text-sm">
        <p>Sign in to tip {profile.name ?? "this streamer"}.</p>
        <Button asChild><Link href={`/auth/login?next=${encodeURIComponent(path ?? "/")}`}>Sign in</Link></Button>
      </div>
    )
  }

  const send = async () => {
    setBusy(true); setError(null)
    const supabase = createClient()
    if (method === "wallet") {
      const { data, error: e } = await supabase.rpc("tip_send_wallet", { p_recipient: profile.user_id, p_amount_cents: amount, p_message: message || null,
        p_anonymous: anonymous, p_board: boardId ?? null })
      setBusy(false)
      const r = (data ?? {}) as { ok?: boolean; reason?: string; number?: string; min?: number; max?: number; room?: number }
      if (e || !r.ok) { setError(tipReason(r.reason, r)); return }
      setDone(`Sent. ${profile.name ?? "They"} got ${usd(amount)} (tip ${r.number}).`)
      onDone?.()
      return
    }
    const res = await fetch("/api/tips/checkout", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ recipient: profile.user_id, amount_cents: amount, message: message || null, anonymous, board: boardId ?? null, return_path: path }),
    })
    const r = await res.json().catch(() => ({})) as { url?: string; reason?: string; min?: number; max?: number; room?: number }
    if (!res.ok || !r.url) { setBusy(false); setError(tipReason(r.reason, r)); return }
    window.location.href = r.url
  }

  if (done) {
    return (
      <div className="space-y-2 text-sm">
        <p className="rounded-md bg-green-500/10 px-3 py-2 text-green-600">{done}</p>
        {profile.thanks && <p className="italic text-muted-foreground">&ldquo;{profile.thanks}&rdquo; - {profile.name}</p>}
        <Button type="button" variant="outline" onClick={() => { setDone(null); setMessage("") }}>Tip again</Button>
      </div>
    )
  }

  const pick = (c: number) => { setAmount(c); setCustom("") }
  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-4 gap-2">
        {PRESETS.map((c) => (
          <Button key={c} type="button" variant={amount === c && !custom ? "default" : "outline"} onClick={() => pick(c)}>{usd(c)}</Button>
        ))}
      </div>
      <div>
        <Label className="text-xs">Other amount ({usd(profile.min_cents)} to {usd(profile.max_cents)})</Label>
        <Input inputMode="decimal" placeholder="e.g. 7.50" value={custom}
               onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ""); setCustom(v); const n = Math.round(Number(v) * 100); if (Number.isFinite(n) && n > 0) setAmount(n) }} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["wallet", "card"] as const).filter((m) => (m === "wallet" ? profile.wallet_on !== false : profile.card_on !== false)).map((m) => (
          <button key={m} type="button" onClick={() => setMethod(m)}
                  className={cn("rounded-md border px-3 py-2 text-left", method === m && "border-primary bg-primary/10")}>
            <span className="font-medium">{m === "wallet" ? "My MAJH wallet" : "Card"}</span>
            <span className="block text-xs text-muted-foreground">{m === "wallet" ? (quote?.wallet_balance_cents !== undefined && quote?.wallet_balance_cents !== null ? `Balance ${usd(quote.wallet_balance_cents)}` : "No card fee") : "Card fee comes off the tip"}</span>
          </button>
        ))}
      </div>
      <div>
        <Label className="text-xs">Message on stream (optional, 140 characters, no links)</Label>
        <Input maxLength={140} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="GG!" />
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />Don&apos;t show my name</label>

      <div className="rounded-md border p-3">
        {quote?.ok ? (
          <dl className="space-y-1">
            <div className="flex justify-between"><dt>You pay</dt><dd>{usd(quote.amount_cents)}</dd></div>
            {method === "card" && <div className="flex justify-between text-muted-foreground"><dt>Card fee (estimate)</dt><dd>−{usd(quote.card_fee_cents)}</dd></div>}
            <div className="flex justify-between text-muted-foreground"><dt>MAJH fee</dt><dd>{quote.platform_fee_cents ? `−${usd(quote.platform_fee_cents)}` : "$0.00"}</dd></div>
            <div className="flex justify-between font-semibold"><dt>{profile.name ?? "They"} get{method === "card" ? "s about" : "s"}</dt><dd>{usd(quote.recipient_gets_cents)}</dd></div>
            {method === "card" && <p className="pt-1 text-xs text-muted-foreground">The exact card fee is known once the card is charged. Card tips are held for {quote.held_days} days before they can withdraw them.</p>}
          </dl>
        ) : quote && !quote.ok ? <p className="text-destructive">{tipReason(quote.reason, quote)}</p> : <p className="text-muted-foreground">Working out the total…</p>}
      </div>
      {error && <p className="text-destructive">{error}</p>}
      <Button type="button" className="w-full" disabled={busy || !quote?.ok} onClick={send}>
        {busy ? "Sending…" : method === "wallet" ? `Tip ${usd(amount)} from my wallet` : `Pay ${usd(amount)} by card`}
      </Button>
    </div>
  )
}

/* A Tip button that opens the form in a side drawer, so the stream keeps playing. Hidden when the person doesn't take tips. */
export function TipButton({ recipientId, boardId, className }: { recipientId: string; boardId?: string | null; className?: string }) {
  const [profile, setProfile] = useState<TipProfile | null>(null)
  useEffect(() => { createClient().rpc("tip_profile", { p_user: recipientId }).then(({ data }) => setProfile(data as TipProfile)) }, [recipientId])
  if (!profile?.accepts) return null
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={className}><HandCoins className="mr-1 h-4 w-4" />Tip</Button>
      </SheetTrigger>
      <SheetContent side="right" className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Tip {profile.name ?? "this streamer"}</SheetTitle>
          <SheetDescription>MAJH takes nothing from tips. The stream keeps playing while you tip.</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6"><TipForm profile={profile} boardId={boardId} /></div>
      </SheetContent>
    </Sheet>
  )
}
