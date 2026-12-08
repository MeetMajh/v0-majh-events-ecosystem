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
  /** Exchange rates for places priced in another currency (migration 103). */
  fx_rates?: FxRate[]
  planning: { key: string; rate: number; purpose: string; basis: string }[]
  gates: { key: string; title: string; requires: string; clearances: { tenant_id: string; tenant: string; jurisdictions: string[] | null; decision_ref: string; cleared_at: string }[] }[]
}

type FxRate = {
  id: string; currency: string; units_per_usd: number; kind: "peg" | "market"; from: string; to: string | null
  status: string; source_url: string; note: string | null; verified_checked_by: string | null; verified_checked_on: string | null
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

  // Both kinds of check go the same way: a request that someone else approves in the Inbox.
  function propose(type: "tax.rate_verify" | "fx.rate_verify", payload: Record<string, string>, done: string) {
    setFlash(null)
    start(async () => {
      try {
        const res = await fetch("/api/intents", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": `${type}-${crypto.randomUUID()}` },
          body: JSON.stringify({ tenant_id: issuerTenantId, type, channel: "web", payload: { ...payload, ...form } }),
        })
        const body = await res.json().catch(() => ({}))
        const problems: string[] = body?.intent?.validation?.problems ?? []
        if (res.status === 202) {
          setFlash({ kind: "ok", text: done })
          setOpen(null)
        } else setFlash({ kind: "error", text: problems.join("; ") || body?.error || "Refused." })
      } finally {
        router.refresh()
      }
    })
  }
  const verify = (jurisdiction: string, tax_type: string) =>
    propose("tax.rate_verify", { jurisdiction, tax_type },
      `Recorded your check of ${jurisdiction} ${tax_type}. A second person approves it in the Inbox; then these rates can be charged.`)
  const verifyFx = (currency: string) =>
    propose("fx.rate_verify", { currency },
      `Recorded your check of the ${currency} rate. A second person approves it in the Inbox; then rewards can be converted at it.`)
  const fxFor = (currency: string) => (config.fx_rates ?? []).filter((f) => f.currency === currency)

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
                {j.currency !== "USD" && (() => {
                  const fx = fxFor(j.currency).find((f) => !f.to || f.to > today())
                  return fx ? (
                    <Badge variant="outline" className={fx.status === "verified" ? "border-emerald-500/30 text-emerald-600" : "border-amber-500/30 text-amber-600"}>
                      US$1 = {j.currency} {Number(fx.units_per_usd).toFixed(2)} · {fx.status}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-amber-500/30 text-amber-600">no {j.currency} exchange rate</Badge>
                  )
                })()}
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

      {/* Exchange rates: a voucher's US-dollar value is converted at a verified rate for the day,
          then local tax is added on top. Pegs are open-ended; floating currencies need a dated rate. */}
      <div className="rounded-lg border border-border p-3 space-y-2">
        <div>
          <p className="font-medium text-foreground">Exchange rates</p>
          <p className="text-xs text-muted-foreground">
            Outside the US a reward keeps its US-dollar value, converted at the central bank&apos;s rate for the day; local tax is added on
            top and remitted in local currency; Car Bar is settled in US dollars at that rate. Only verified rates are used.
          </p>
        </div>
        {(config.fx_rates ?? []).length === 0 && <p className="text-xs text-muted-foreground">No exchange rates recorded.</p>}
        {Array.from(new Set((config.fx_rates ?? []).map((f) => f.currency))).map((cur) => {
          const rows = fxFor(cur)
          const provisional = rows.some((r) => r.status === "provisional")
          const key = `fx:${cur}`
          return (
            <div key={cur} className="border-t border-border pt-2 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">{cur}</span>
                <Badge variant="outline" className={provisional ? "border-amber-500/30 text-amber-600" : "border-emerald-500/30 text-emerald-600"}>
                  {provisional ? "provisional" : "verified"}
                </Badge>
              </div>
              {rows.map((r) => (
                <p key={r.id} className="text-xs text-muted-foreground">
                  US$1 = {cur} {Number(r.units_per_usd).toFixed(r.kind === "peg" ? 2 : 4)} · {r.kind === "peg" ? `fixed since ${r.from}` : `${r.from} to ${r.to}`}{" "}
                  <a href={r.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                    source <ExternalLink className="h-3 w-3" />
                  </a>
                  {r.note ? <span className="block italic">{r.note}</span> : null}
                  {r.verified_checked_by ? <span className="block">Checked by {r.verified_checked_by} on {r.verified_checked_on}.</span> : null}
                </p>
              ))}
              {canWrite && provisional && (open === key ? (
                <div className="grid gap-2 sm:grid-cols-4">
                  <Input placeholder="Central bank page (https://…)" value={form.evidence_url} onChange={(e) => setForm({ ...form, evidence_url: e.target.value })} className="sm:col-span-2" />
                  <Input placeholder="Your name" value={form.checked_by_name} onChange={(e) => setForm({ ...form, checked_by_name: e.target.value })} />
                  <Input type="date" value={form.checked_on} onChange={(e) => setForm({ ...form, checked_on: e.target.value })} />
                  <div className="sm:col-span-4 flex gap-2">
                    <Button size="sm" disabled={busy || !form.evidence_url || !form.checked_by_name} onClick={() => verifyFx(cur)}>
                      I checked this rate against the central bank
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" variant="outline" onClick={() => { setOpen(key); setForm({ ...form, evidence_url: rows[0]?.source_url ?? "" }) }}>
                  Verify this rate
                </Button>
              ))}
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
              {g.title}: {g.clearances.length === 0
                ? "closed for every business"
                : g.clearances.map((c) => `open for ${c.tenant}${c.jurisdictions ? ` in ${c.jurisdictions.join(", ")}` : " everywhere"} (${c.decision_ref})`).join("; ")}
              {" "}— each business clears it for itself: {g.requires}
            </p>
          ))}
        </div>
      </div>
    </section>
  )
}
