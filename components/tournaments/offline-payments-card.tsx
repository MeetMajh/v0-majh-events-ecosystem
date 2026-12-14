"use client"

import { useCallback, useEffect, useState } from "react"
import { Banknote, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  Entries marked paid with no platform payment (migration 164). An organizer/TO records how each was paid
  outside the platform (cash at the door, venue card terminal, bank transfer); it's logged with who recorded
  it and counts as "collected outside the platform", never as wallet money. Recorded payments can be voided
  with a reason.
*/

type Summary = { unbackedPaid?: string[]; offlineCount?: number; totalOffline?: number }
type Offline = { id: string; user_id: string; amount_cents: number; method: string; note: string | null; recorded_at: string }
const METHOD: Record<string, string> = { cash: "Cash", card_terminal: "Venue card terminal", bank_transfer: "Bank transfer", other: "Other" }

export function OfflinePaymentsCard({ tournamentId, entryFeeCents }: { tournamentId: string; entryFeeCents: number }) {
  const supabase = createClient()
  const { toast } = useToast()
  const [sum, setSum] = useState<Summary | null>(null)
  const [recorded, setRecorded] = useState<Offline[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [form, setForm] = useState<Record<string, { amount: string; method: string; note: string }>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [{ data: s }, { data: off }] = await Promise.all([
      supabase.rpc("tournament_payment_summary", { p_tournament: tournamentId }),
      supabase.from("tournament_offline_payments").select("id, user_id, amount_cents, method, note, recorded_at").eq("tournament_id", tournamentId).is("voided_at", null).order("recorded_at"),
    ])
    const summary = s as Summary | null
    setSum(summary); setRecorded((off as Offline[] | null) ?? [])
    const ids = [...new Set([...(summary?.unbackedPaid ?? []), ...((off as Offline[] | null) ?? []).map((o) => o.user_id)])]
    if (ids.length) {
      const { data: people } = await supabase.from("profiles").select("id, display_name, first_name, last_name, username").in("id", ids)
      setNames(Object.fromEntries((people ?? []).map((p) => [p.id, p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || p.username || "Player"])))
    }
  }, [supabase, tournamentId])
  useEffect(() => { load() }, [load])

  async function record(uid: string) {
    const f = form[uid] ?? { amount: (entryFeeCents / 100).toFixed(2), method: "cash", note: "" }
    const cents = Math.round(Number(f.amount) * 100)
    if (!Number.isFinite(cents) || cents < 0) { toast({ title: "Enter the amount paid", variant: "destructive" }); return }
    setBusy(uid)
    const { data, error } = await supabase.rpc("tournament_record_offline_payment", { p_tournament: tournamentId, p_player: uid, p_amount_cents: cents, p_method: f.method, p_note: f.note || null })
    setBusy(null)
    const r = data as { ok?: boolean; reason?: string } | null
    if (error || !r?.ok) { toast({ title: "Not recorded", description: r?.reason === "organizer_or_to_only" ? "Only this tournament's organizer or TOs can record payments." : error?.message || r?.reason, variant: "destructive" }); return }
    toast({ title: "Payment recorded", description: `${names[uid] ?? "Player"}: ${METHOD[f.method]}` }); load()
  }

  async function voidIt(id: string) {
    const reason = window.prompt("Why are you voiding this payment record?")
    if (!reason) return
    const { data } = await supabase.rpc("tournament_void_offline_payment", { p_payment: id, p_reason: reason })
    if ((data as { ok?: boolean } | null)?.ok) { toast({ title: "Payment record voided" }); load() }
    else toast({ title: "Not voided", description: (data as { reason?: string } | null)?.reason, variant: "destructive" })
  }

  if (!sum) return null
  const unbacked = sum.unbackedPaid ?? []
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="flex items-center gap-2 text-sm font-medium"><Banknote className="h-4 w-4" />Paid outside the platform</p>
      {(sum.offlineCount ?? 0) > 0 && (
        <p className="text-sm text-muted-foreground">{sum.offlineCount} recorded · ${((sum.totalOffline ?? 0) / 100).toFixed(2)} held by the organizer (not in wallets)</p>
      )}
      {unbacked.length > 0 && (
        <p className="text-sm text-amber-600">{unbacked.length} marked paid with no payment on record. Record how each was paid:</p>
      )}
      {unbacked.map((uid) => {
        const f = form[uid] ?? { amount: (entryFeeCents / 100).toFixed(2), method: "cash", note: "" }
        const set = (k: keyof typeof f, v: string) => setForm({ ...form, [uid]: { ...f, [k]: v } })
        return (
          <div key={uid} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-40 truncate font-medium">{names[uid] ?? "Player"}</span>
            <Input className="w-24" inputMode="decimal" value={f.amount} onChange={(e) => set("amount", e.target.value)} aria-label="Amount paid" />
            <Select value={f.method} onValueChange={(v) => set("method", v)}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(METHOD).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="w-48" placeholder="Note (optional)" value={f.note} onChange={(e) => set("note", e.target.value)} />
            <Button size="sm" onClick={() => record(uid)} disabled={busy === uid}>{busy === uid && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Record</Button>
          </div>
        )
      })}
      {recorded.length > 0 && (
        <div className="divide-y text-sm">
          {recorded.map((o) => (
            <div key={o.id} className="flex items-center justify-between py-1.5">
              <span>{names[o.user_id] ?? "Player"} · ${(o.amount_cents / 100).toFixed(2)} · {METHOD[o.method]}{o.note ? ` · ${o.note}` : ""}</span>
              <Button size="sm" variant="ghost" onClick={() => voidIt(o.id)}>Void</Button>
            </div>
          ))}
        </div>
      )}
      {unbacked.length === 0 && recorded.length === 0 && <p className="text-sm text-muted-foreground">No offline payments.</p>}
    </div>
  )
}
