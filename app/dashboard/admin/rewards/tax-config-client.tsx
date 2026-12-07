"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ExternalLink } from "lucide-react"

/*
  REWARDS-001 §6 — the tax configuration (migration 100).

  Every rate starts PROVISIONAL and is never charged until a person opens the
  official source, confirms the figures, and records it here (tax.rate_verify,
  four eyes: someone else approves in the Inbox). Planning rates are for quotes
  only and are never charged.
*/

type Rate = {
  id: string; tax_type: string; category: string; rate: number; rounding: string; from: string; to: string | null
  status: string; source_url: string; note: string | null; verified_checked_by: string | null; verified_checked_on: string | null
}
type Component = { jurisdiction: string; tax_type: string; authority: string; threshold_amount: number | null; threshold_currency: string | null; threshold_note: string | null }
export type TaxJurisdiction = {
  code: string; name: string; parent_code: string | null; level: string; currency: string; prices_include_tax: boolean
  note: string | null; components: Component[]; rates: Rate[]
}
export type TaxConfig = {
  jurisdictions: TaxJurisdiction[]
  registrations: { id: string; authority: string; tax_type: string; status: string; registration_number: string | null; effective_from: string; effective_to: string | null }[]
  planning: { key: string; rate: number; purpose: string; basis: string }[]
  gates: { key: string; title: string; requires: string; cleared: boolean; decision_ref: string | null }[]
}

const pct = (r: number) => `${(Number(r) * 100).toFixed(Number(r) * 100 % 1 ? 2 : 0)}%`
const CATEGORY: Record<string, string> = {
  prepared_food: "Food", beverage_nonalcoholic: "Soft drink", beverage_alcoholic: "Alcoholic drink",
  alcohol_sealed: "Sealed alcohol", merchandise: "Merchandise", "*": "All items",
}
const today = () => new Date().toISOString().slice(0, 10)

export default function TaxConfigClient({ issuerTenantId, canWrite, config }: { issuerTenantId: string; canWrite: boolean; config: TaxConfig }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [form, setForm] = useState({ evidence_url: "", checked_by_name: "", checked_on: today() })

  function verify(jurisdiction: string, tax_type: string) {
    setFlash(null)
    start(async () => {
      try {
        const res = await fetch("/api/intents", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": `tax.rate_verify-${crypto.randomUUID()}` },
          body: JSON.stringify({ tenant_id: issuerTenantId, type: "tax.rate_verify", channel: "web", payload: { jurisdiction, tax_type, ...form } }),
        })
        const body = await res.json().catch(() => ({}))
        const problems: string[] = body?.intent?.validation?.problems ?? []
        if (res.status === 202) {
          setFlash({ kind: "ok", text: `Recorded your check of ${jurisdiction} ${tax_type}. A second person approves it in the Inbox; then these rates can be charged.` })
          setOpen(null)
        } else setFlash({ kind: "error", text: problems.join("; ") || body?.error || "Refused." })
      } finally {
        router.refresh()
      }
    })
  }

  const byParent = (parent: string | null) => config.jurisdictions.filter((j) => j.parent_code === parent && j.code !== "US")
  const ordered = [
    ...config.jurisdictions.filter((j) => j.code.startsWith("US-") && j.level === "state"),
    ...config.jurisdictions.filter((j) => j.level === "locality"),
    ...config.jurisdictions.filter((j) => j.level === "country" && j.code !== "US"),
  ]
  void byParent

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Tax</h2>
        <p className="text-sm text-muted-foreground">
          Each place an event can be held, every tax that applies there, and its rates by item. A voucher is taken only where every
          tax has a <span className="font-medium">verified</span> rate and a recorded registration (recorded by Car Bar&apos;s owner in Close-out → Rewards).
        </p>
      </div>
      {flash && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${flash.kind === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "border-destructive/30 bg-destructive/10 text-destructive"}`}>
          {flash.text}
        </div>
      )}

      <div className="space-y-4">
        {ordered.map((j) => {
          if (j.components.length === 0) {
            return (
              <p key={j.code} className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{j.name}</span> — {j.note ?? "choose a locality within it."}
              </p>
            )
          }
          return (
            <div key={j.code} className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium text-foreground">
                  {j.name} <span className="text-xs text-muted-foreground">{j.code} · {j.currency}{j.prices_include_tax ? " · prices include tax" : ""}</span>
                </p>
                {j.currency !== "USD" && <Badge variant="outline" className="text-amber-600 border-amber-500/30">Stored; not chargeable until multi-currency settlement</Badge>}
              </div>
              {j.note && <p className="text-xs text-muted-foreground">{j.note}</p>}
              {j.components.map((c) => {
                const rates = j.rates.filter((r) => r.tax_type === c.tax_type)
                const provisional = rates.some((r) => r.status === "provisional")
                const key = `${j.code}:${c.tax_type}`
                const reg = config.registrations.find((g) => g.authority === c.authority && g.tax_type === c.tax_type && !g.effective_to)
                return (
                  <div key={key} className="border-t border-border pt-2 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        <span className="font-medium uppercase">{c.tax_type}</span>
                        <span className="text-muted-foreground"> · filed with {c.authority}</span>
                        {c.threshold_amount ? <span className="text-muted-foreground"> · registration threshold {c.threshold_currency} {Number(c.threshold_amount).toLocaleString()}</span> : null}
                      </span>
                      <span className="flex gap-2">
                        <Badge variant="outline" className={provisional ? "border-amber-500/30 text-amber-600" : "border-emerald-500/30 text-emerald-600"}>
                          {provisional ? "provisional" : "verified"}
                        </Badge>
                        <Badge variant="outline" className={reg ? "border-emerald-500/30 text-emerald-600" : "text-muted-foreground"}>
                          {reg ? `${reg.status.replace("_", " ")}${reg.registration_number ? ` ${reg.registration_number}` : ""}` : "no registration"}
                        </Badge>
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {rates.map((r) => (
                        <span key={r.id} title={r.note ?? undefined}>
                          {CATEGORY[r.category] ?? r.category} {pct(r.rate)}
                          {r.rounding === "md_bracket_6" ? " (bracket)" : ""}
                          {r.to ? ` until ${r.to}` : r.from > today() ? ` from ${r.from}` : ""}
                        </span>
                      ))}
                      {rates[0] && (
                        <a href={rates[0].source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                          source <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {rates.filter((r) => r.note).slice(0, 2).map((r) => (
                      <p key={r.id + "n"} className="text-xs text-muted-foreground italic">{r.note}</p>
                    ))}
                    {!provisional && rates[0]?.verified_checked_by && (
                      <p className="text-xs text-muted-foreground">Checked by {rates[0].verified_checked_by} on {rates[0].verified_checked_on}.</p>
                    )}
                    {canWrite && provisional && (open === key ? (
                      <div className="grid gap-2 sm:grid-cols-4">
                        <Input placeholder="Official page or saved copy (https://…)" value={form.evidence_url} onChange={(e) => setForm({ ...form, evidence_url: e.target.value })} className="sm:col-span-2" />
                        <Input placeholder="Your name" value={form.checked_by_name} onChange={(e) => setForm({ ...form, checked_by_name: e.target.value })} />
                        <Input type="date" value={form.checked_on} onChange={(e) => setForm({ ...form, checked_on: e.target.value })} />
                        <div className="sm:col-span-4 flex gap-2">
                          <Button size="sm" disabled={busy || !form.evidence_url || !form.checked_by_name} onClick={() => verify(j.code, c.tax_type)}>
                            I checked every rate above against the official source
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => { setOpen(key); setForm({ ...form, evidence_url: rates[0]?.source_url ?? "" }) }}>
                        Verify these rates
                      </Button>
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border p-3 text-sm">
          <p className="font-medium text-foreground">Planning rates (quotes only, never charged)</p>
          {config.planning.map((a) => (
            <p key={a.key} className="text-xs text-muted-foreground">
              {a.key.replace(/_/g, " ")}: {pct(a.rate)} — {a.purpose}
            </p>
          ))}
        </div>
        <div className="rounded-lg border border-border p-3 text-sm">
          <p className="font-medium text-foreground">Program gates</p>
          {config.gates.map((g) => (
            <p key={g.key} className="text-xs text-muted-foreground">
              {g.title}: {g.cleared ? `open (${g.decision_ref})` : "closed"} — needs {g.requires}
            </p>
          ))}
        </div>
      </div>
    </section>
  )
}
