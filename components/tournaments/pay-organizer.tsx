"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, Copy, ExternalLink, Loader2, Trash2, Wallet } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"

/*
  Organiser payment links (migration 224). MAJH never holds entry money: the organiser lists how players pay them, the player
  pays there and reports it ("I've paid"), and the organiser confirms it, which records the payment and finishes "Do it for me".
  Kinds are rows in core.payment_link_kinds; every write is a tournament_pay_* / tournament_payment_claim* function.
*/

type Option = { id: string; kind: string; label: string; shape: "link" | "handle" | "in_person"; target: string | null; note: string | null }
type Kind = { key: string; label: string; shape: Option["shape"]; placeholder: string | null; help: string | null; active: boolean; inactive_reason: string | null }
type Claim = { id: string; status: "pending" | "confirmed" | "rejected" | "withdrawn"; kind: string; reference: string | null; claimed_at: string; reason: string | null }
type PayOptions = { ok: boolean; fee_cents: number; your_due_cents?: number | null; your_discount_cents?: number | null; manager: boolean; entrant: boolean; payment_status: string | null; claim: Claim | null; options: Option[]; kinds: Kind[] | null }
type ListedClaim = { id: string; name: string; label: string; reference: string | null; amount_cents: number; status: string; claimed_at: string; reason: string | null }

const money = (c: number) => `$${(c / 100).toFixed(2)}`
const REASONS: Record<string, string> = {
  organizer_or_to_only: "Only this tournament's organiser or TOs can do that.",
  bad_link: "That link isn't an https address on that service.",
  bad_handle: "Enter between 2 and 200 characters.",
  kind_off: "That payment method is switched off on MAJH.",
  not_entered: "You're not entered in this tournament.",
  nothing_to_pay: "Your entry is already paid.",
  not_offered: "The organiser doesn't take that method for this event.",
  reason_required: "Say why, so the player knows what to check.",
  already_decided: "That payment was already decided.",
  already_recorded: "A payment is already recorded for this player.",
}
const reasonText = (r?: string, detail?: string) => detail ?? (r ? REASONS[r] ?? r : "Something went wrong.")

function useOptions(tournamentId: string) {
  const [data, setData] = useState<PayOptions | null>(null)
  const load = useCallback(async () => {
    const { data } = await createClient().rpc("tournament_pay_options", { p_tournament: tournamentId })
    setData(data as PayOptions | null)
  }, [tournamentId])
  useEffect(() => { void load() }, [load])
  return { data, load }
}

function OptionLine({ o }: { o: Option }) {
  const [copied, setCopied] = useState(false)
  if (o.shape === "link" && o.target) return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size="sm"><a href={o.target} target="_blank" rel="noopener noreferrer nofollow">Pay with {o.label.replace(/ payment link$/, "")} <ExternalLink className="ml-1 h-3 w-3" /></a></Button>
      {o.note && <span className="text-xs text-muted-foreground">{o.note}</span>}
    </div>
  )
  return (
    <div className="text-sm">
      <span className="font-medium">{o.label}:</span>{" "}
      {o.target ? <span className="break-all">{o.target}</span> : <span className="text-muted-foreground">shown once you're registered</span>}
      {o.target && o.shape === "handle" && (
        <Button variant="ghost" size="sm" className="ml-1 h-7 px-2" onClick={() => { void navigator.clipboard.writeText(o.target!); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}<span className="sr-only">Copy</span>
        </Button>
      )}
      {o.note && <span className="block text-xs text-muted-foreground">{o.note}</span>}
    </div>
  )
}

/* Player side, on the tournament page (#pay). */
export function PayOrganizer({ tournamentId }: { tournamentId: string }) {
  const { data, load } = useOptions(tournamentId)
  const [kind, setKind] = useState<string>("")
  const [reference, setReference] = useState("")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  if (!data?.ok || data.fee_cents <= 0 || !data.entrant) return null
  const due = data.your_due_cents ?? data.fee_cents
  const paid = data.payment_status === "paid" || data.payment_status === "free"
  const claim = data.claim
  const pending = claim?.status === "pending"
  async function report() {
    const k = kind || data!.options[0]?.kind
    if (!k) return
    setBusy(true); setNote(null)
    const { data: r } = await createClient().rpc("tournament_payment_claim", { p_tournament: tournamentId, p_kind: k, p_reference: reference || null })
    setBusy(false)
    const res = r as { ok?: boolean; reason?: string } | null
    if (!res?.ok) { setNote(reasonText(res?.reason)); return }
    setNote("Sent. The organiser will confirm it once they see the money."); setReference(""); void load()
  }
  async function withdraw() {
    if (!claim) return
    await createClient().rpc("tournament_payment_claim_withdraw", { p_claim: claim.id }); void load()
  }
  return (
    <Card id="pay" className="scroll-mt-24">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-4 w-4" />Pay the organiser {paid ? <Badge>Paid</Badge> : pending ? <Badge variant="outline">Waiting for the organiser</Badge> : <Badge variant="outline">{money(due)} due</Badge>}</CardTitle>
        <CardDescription>The {money(due)} entry{(data.your_discount_cents ?? 0) > 0 ? ` (${money(data.your_discount_cents ?? 0)} member discount off ${money(data.fee_cents)})` : ""} goes straight to the organiser; MAJH never holds it. Pay one of the ways below, then tell them with "I've paid".</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {paid && <p className="text-sm">Your entry is paid. Nothing else to do.</p>}
        {!paid && data.options.length === 0 && <p className="text-sm text-muted-foreground">The organiser hasn't listed how to pay yet. Pay them at the venue, or ask them in Help below.</p>}
        {!paid && data.options.map((o) => <OptionLine key={o.id} o={o} />)}
        {!paid && claim?.status === "rejected" && <p className="text-sm text-destructive">The organiser couldn't find your last payment: {claim.reason}</p>}
        {!paid && pending && (
          <p className="text-sm">You reported paying by {data.options.find((o) => o.kind === claim!.kind)?.label ?? claim!.kind}{claim!.reference ? ` (reference ${claim!.reference})` : ""}. <Button variant="link" className="h-auto p-0" onClick={withdraw}>Take it back</Button></p>
        )}
        {!paid && data.options.length > 0 && (
          <div className="flex flex-wrap items-end gap-2 border-t pt-3">
            <div className="min-w-40">
              <Select value={kind || data.options[0].kind} onValueChange={setKind}>
                <SelectTrigger aria-label="How you paid"><SelectValue /></SelectTrigger>
                <SelectContent>{data.options.map((o) => <SelectItem key={o.kind} value={o.kind}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Input className="w-48" placeholder="Reference or note (optional)" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
            <Button disabled={busy} onClick={report}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{pending ? "Update" : "I've paid"}</Button>
          </div>
        )}
        {note && <p className="text-sm">{note}</p>}
      </CardContent>
    </Card>
  )
}

/* Organiser side, on the tournament controller's money card. */
export function PayLinksCard({ tournamentId }: { tournamentId: string }) {
  const { data, load } = useOptions(tournamentId)
  const [kind, setKind] = useState("")
  const [target, setTarget] = useState("")
  const [extra, setExtra] = useState("")
  const [claims, setClaims] = useState<ListedClaim[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const loadClaims = useCallback(async () => {
    const { data } = await createClient().rpc("tournament_payment_claims_list", { p_tournament: tournamentId })
    setClaims(((data as { claims?: ListedClaim[] } | null)?.claims) ?? [])
  }, [tournamentId])
  useEffect(() => { void loadClaims() }, [loadClaims])
  if (!data?.ok || !data.manager) return null
  const kinds = (data.kinds ?? []).filter((k) => k.active)
  const off = (data.kinds ?? []).filter((k) => !k.active)
  const chosen = kinds.find((k) => k.key === (kind || kinds[0]?.key))
  async function add() {
    if (!chosen) return
    setBusy("add"); setNote(null)
    const { data: r } = await createClient().rpc("tournament_pay_link_set", { p_tournament: tournamentId, p_kind: chosen.key, p_target: target, p_note: extra || null })
    setBusy(null)
    const res = r as { ok?: boolean; reason?: string; detail?: string; hosts?: string[] } | null
    if (!res?.ok) { setNote(reasonText(res?.reason, res?.detail) + (res?.hosts?.length ? ` (${res.hosts.join(", ")})` : "")); return }
    setTarget(""); setExtra(""); void load()
  }
  async function remove(id: string) {
    await createClient().rpc("tournament_pay_link_remove", { p_link: id }); void load()
  }
  async function decide(id: string, confirm: boolean) {
    const reason = confirm ? null : window.prompt("What should the player check? (they'll see this)")
    if (!confirm && !reason) return
    setBusy(id); setNote(null)
    const { data: r } = await createClient().rpc("tournament_payment_claim_decide", { p_claim: id, p_confirm: confirm, p_reason: reason })
    setBusy(null)
    const res = r as { ok?: boolean; reason?: string } | null
    if (!res?.ok) setNote(reasonText(res?.reason))
    void loadClaims(); void load()
  }
  const open = claims.filter((c) => c.status === "pending")
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-sm font-medium">How players pay you</p>
      <p className="text-xs text-muted-foreground">Entries are paid to you directly; MAJH never holds the money. Links show on the event page; Zelle, bank and venue details only to registered players.</p>
      {data.options.length === 0 && <p className="text-sm text-muted-foreground">No payment methods yet.</p>}
      {data.options.map((o) => (
        <div key={o.id} className="flex items-start gap-2">
          <div className="flex-1"><OptionLine o={o} /></div>
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => remove(o.id)} aria-label={`Remove ${o.label}`}><Trash2 className="h-3 w-3" /></Button>
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2 border-t pt-3">
        <div className="min-w-44">
          <Select value={chosen?.key ?? ""} onValueChange={setKind}>
            <SelectTrigger aria-label="Payment method"><SelectValue placeholder="Method" /></SelectTrigger>
            <SelectContent>{kinds.map((k) => <SelectItem key={k.key} value={k.key}>{k.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Input className="min-w-56 flex-1" placeholder={chosen?.placeholder ?? ""} value={target} onChange={(e) => setTarget(e.target.value)} />
        <Input className="w-48" placeholder="Note for players (optional)" value={extra} maxLength={200} onChange={(e) => setExtra(e.target.value)} />
        <Button disabled={busy === "add" || !target.trim()} onClick={add}>Add</Button>
      </div>
      {chosen?.help && <p className="text-xs text-muted-foreground">{chosen.help}</p>}
      {off.length > 0 && <p className="text-xs text-muted-foreground">Not offered: {off.map((k) => `${k.label} (${k.inactive_reason})`).join(" ")}</p>}
      <div className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">Payments players reported {open.length > 0 && <Badge className="ml-1">{open.length} to confirm</Badge>}</p>
        {claims.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
        {claims.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1">{c.name}: {money(c.amount_cents)} by {c.label}{c.reference ? `, reference ${c.reference}` : ""}</span>
            {c.status === "pending" ? (<>
              <Button size="sm" disabled={busy === c.id} onClick={() => decide(c.id, true)}>Confirm</Button>
              <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => decide(c.id, false)}>Not received</Button>
            </>) : <Badge variant="outline">{c.status === "confirmed" ? "Confirmed" : `Not received: ${c.reason ?? ""}`}</Badge>}
          </div>
        ))}
      </div>
      {note && <p className="text-sm text-destructive">{note}</p>}
    </div>
  )
}
