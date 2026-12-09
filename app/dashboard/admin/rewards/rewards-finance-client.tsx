"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CheckCircle2, Download, Loader2, Search, XCircle } from "lucide-react"
import { findPlayers, type PlayerMatch } from "@/lib/rewards-admin-actions"

/*
  REWARDS-001 finance screen. Each form proposes ONE intent to /api/intents
  with a fresh idempotency key; the database validates, records who asked,
  and holds it for a second person (four eyes) or applies it. What comes back
  is shown in the database's own words.
*/

type Check = { check: string; ok: boolean; found: number }
export type Finance = {
  verification: {
    ok: boolean
    balanced: boolean
    correctly_booked: boolean
    unbalanced_entries: { entry: string; difference_cents: number }[]
    reconciliation_differences: { account: string; difference_cents: number }[]
    checks: Check[]
    checked_at: string
  }
  reconciliation: { account: string; account_name: string; journal_balance_cents: number; outstanding_cents: number; difference_cents: number }[]
  pending_exposure: { accounting_treatment: string; points: number; lots: number; face_value_cents: number }[]
  valuations: { id: string; accounting_treatment: string; cents_per_point: number; status: string; basis: string; approved_by: string | null; approved_on: string | null; effective_from: string }[]
  pools: { pool_id: string; name: string; funder_kind: string; sponsor_id: string | null; funder_tenant_id: string | null; tournament_id: string | null; reward_funding_cents: number; campaign_fee_cents: number; points_total: number; points_awarded: number; points_remaining: number; status: string; unused_terms: string }[]
  prizes: { user_id: string; tax_year: number; prizes: number; total_fmv_cents: number; threshold_cents: number; reporting_status: string; w9_on_file: boolean; w9_stage?: string }[]
  w9_policy?: { request_cents: number; reminder_cents: number; required_cents: number; decision_ref: string; effective_from: string } | null
  owed: {
    payee_tenant_id: string; settlement_kind: string; status: string; lines: number; amount_cents: number; tax_cents: number
    currency?: string; local_amount_minor?: number | null
  }[]
  /** Prizes approved but waiting for the player's W-9 (migration 103, D-019). */
  prize_holds?: {
    id: string; user_id: string; player: string | null; points: number; description: string; held_reason: string
    status: "held" | "released" | "cancelled"; tax_year: number; created_at: string
    released_at: string | null; cancelled_at: string | null; cancel_reason: string | null
    /** w9: released by the player's W-9. foreign: W-8BEN player, released by finance (migration 116). */
    hold_kind?: "w9" | "foreign"; release_note?: string | null
  }[]
  statements: { id: string; payer_tenant_id: string; payee_tenant_id: string; settlement_kind: string; period_start: string; period_end: string; lines: number; total_cents: number; item_cents: number; tax_cents: number; fee_cents: number; status: string; confirmed_at: string | null; paid_on: string | null; payment_reference: string | null
    by_currency?: { currency: string; lines: number; usd_cents: number; local_minor: number | null }[] | null
    paid_currency?: string | null; paid_amount_minor?: number | null; fx_difference_cents?: number | null }[]
  policy: { key: string; version: string; status: string } | null
}

type Venue = { venue_tenant_id: string; name: string; acceptance_rate: number; fee_cents: number; counsel_signoff_on: string | null; ended_on: string | null }
type LiveVoucher = { id: string; code: string; points: number; price_cents: number; expires_at: string; player: string; venue: string }

const money = (c: number | string | null | undefined) => `$${(Number(c ?? 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const TREATMENT: Record<string, string> = {
  asc606_material_right: "Purchase points (ASC 606, 2600)",
  promotional_obligation: "Promotional points (2610)",
  prize_obligation: "Prize points (2620)",
}
const today = () => new Date().toISOString().slice(0, 10)
const toCents = (v: string) => Math.round(Number.parseFloat(v.replace(/[^0-9.]/g, "")) * 100)

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

const selectClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm"

export default function RewardsFinanceClient({
  userId: _userId,
  issuerTenantId,
  canWrite,
  finance,
  tournaments,
  sponsors,
  venues,
  vouchers,
  playerNames,
  tenantNames,
}: {
  userId: string
  issuerTenantId: string
  canWrite: boolean
  finance: Finance
  tournaments: { id: string; name: string; start_date: string | null; status: string | null }[]
  sponsors: { id: string; name: string }[]
  venues: Venue[]
  vouchers: LiveVoucher[]
  playerNames: Record<string, string>
  tenantNames: Record<string, string>
}) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const v = finance.verification

  function submit(type: string, payload: Record<string, unknown>, done?: () => void) {
    setFlash(null)
    start(async () => {
      try {
        const res = await fetch("/api/intents", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": `${type}-${crypto.randomUUID()}` },
          body: JSON.stringify({ tenant_id: issuerTenantId, type, channel: "web", payload }),
        })
        const body = await res.json().catch(() => ({}))
        const problems: string[] = body?.intent?.validation?.problems ?? []
        if (res.status === 202) setFlash({ kind: "ok", text: `Requested. A second person approves it in the Inbox. ${body?.outcome ?? ""}` })
        else if (res.status === 201) setFlash({ kind: "ok", text: body?.outcome ?? "Done." })
        else setFlash({ kind: "error", text: problems.join("; ") || body?.outcome || body?.error || "Refused." })
        if (res.status === 201 || res.status === 202) done?.()
      } catch {
        setFlash({ kind: "error", text: "No connection; nothing was requested." })
      } finally {
        router.refresh()
      }
    })
  }

  // ------------------------------------------------------------------ forms state
  const [val, setVal] = useState({ accounting_treatment: "asc606_material_right", cents_per_point: "", status: "approved", basis: "", approved_by: "", approved_on: today() })
  const [award, setAward] = useState({ query: "", player: null as PlayerMatch | null, matches: [] as PlayerMatch[], points: "", reason: "", point_source: "tournament_prize", tournament_id: "", placement: "", pool_id: "" })
  const [pool, setPool] = useState({ name: "", funder_kind: "sponsor", sponsor_id: "", funder_tenant_id: "", tournament_id: "", funding: "", cash: "", cash_received_on: today(), payment_reference: "", unused_terms: "sponsor_credit_12m_then_community_pool" })
  const [stmt, setStmt] = useState({ payee_tenant_id: venues[0]?.venue_tenant_id ?? "", period_start: "", period_end: "" })
  const [paid, setPaid] = useState<Record<string, { paid_on: string; payment_reference: string; currency?: string; amount?: string }>>({})
  const [voids, setVoids] = useState<Record<string, string>>({})
  const [holdCancel, setHoldCancel] = useState<Record<string, string>>({})
  const [holdRelease, setHoldRelease] = useState<Record<string, string>>({})
  const [searching, startSearch] = useTransition()

  const fundingCents = toCents(pool.funding || "0")
  const feeCents = Math.round(fundingCents * 0.1) // REWARDS-001 §8.2 default: 10% on top
  const openPools = finance.pools.filter((p) => p.status === "open")

  return (
    <div className="space-y-6">
      {flash && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${flash.kind === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "border-destructive/30 bg-destructive/10 text-destructive"}`}>
          {flash.text}
        </div>
      )}
      {!canWrite && <p className="text-sm text-muted-foreground">You can read these books. Proposing changes needs write_finance.</p>}

      {/* ------------------------------------------------------------ the books */}
      <Section
        title="Do the books reconcile?"
        hint="Balanced and correctly booked are checked separately (D-005). A difference is named here, never absorbed."
      >
        <div className="flex flex-wrap gap-3">
          {[
            ["Overall", v.ok],
            ["Journal balanced", v.balanced],
            ["Correctly booked", v.correctly_booked],
          ].map(([label, ok]) => (
            <Badge key={String(label)} variant="outline" className={ok ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" : "border-destructive/30 bg-destructive/10 text-destructive"}>
              {ok ? <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> : <XCircle className="mr-1 h-3.5 w-3.5" />}
              {label as string}
            </Badge>
          ))}
          <span className="text-xs text-muted-foreground self-center">checked {new Date(v.checked_at).toLocaleString()}</span>
        </div>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {v.checks.map((c) => (
            <li key={c.check} className="flex items-center gap-2">
              {c.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-destructive" />}
              <span className={c.ok ? "text-muted-foreground" : "text-destructive"}>
                {c.check}
                {!c.ok && ` — ${c.found} found`}
              </span>
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Account</th>
                <th className="py-2 pr-4 text-right font-medium">Journal</th>
                <th className="py-2 pr-4 text-right font-medium">Subledger</th>
                <th className="py-2 text-right font-medium">Difference</th>
              </tr>
            </thead>
            <tbody>
              {finance.reconciliation.map((r) => (
                <tr key={r.account} className="border-t border-border">
                  <td className="py-2 pr-4">{r.account} · {r.account_name}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{money(r.journal_balance_cents)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{money(r.outstanding_cents)}</td>
                  <td className={`py-2 text-right tabular-nums ${Number(r.difference_cents) === 0 ? "text-muted-foreground" : "text-destructive font-medium"}`}>{money(r.difference_cents)}</td>
                </tr>
              ))}
              {finance.reconciliation.length === 0 && (
                <tr><td colSpan={4} className="py-3 text-muted-foreground">No rewards activity yet — every account is zero.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <a href="/api/admin/rewards/journal" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
          <Download className="h-4 w-4" /> Journal plan (CSV) for the accountant
        </a>
        <p className="text-xs text-muted-foreground">
          The journal plan is the auditable record. It is posted to the books only when posting is enabled for MAJH Events (D-001).
        </p>
      </Section>

      {/* ------------------------------------------------------------ valuation */}
      <Section
        title="Valuation"
        hint="Purchase points stay pending — no value, not spendable — until the accountant's value is approved here (REWARDS-001 §5.3). Approving releases every pending lot at that value."
      >
        {finance.pending_exposure.length > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
            Pending:{" "}
            {finance.pending_exposure.map((p) => `${Number(p.points).toLocaleString()} points in ${p.lots} lot${p.lots === 1 ? "" : "s"} (${TREATMENT[p.accounting_treatment] ?? p.accounting_treatment})`).join("; ")}.
            At face value that would be {money(finance.pending_exposure.reduce((s, p) => s + Number(p.face_value_cents), 0))}.
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-2 pr-4 font-medium">Treatment</th><th className="py-2 pr-4 font-medium">¢ per point</th><th className="py-2 pr-4 font-medium">Status</th><th className="py-2 pr-4 font-medium">From</th><th className="py-2 font-medium">Basis</th></tr>
            </thead>
            <tbody>
              {finance.valuations.map((r) => (
                <tr key={r.id} className="border-t border-border align-top">
                  <td className="py-2 pr-4">{TREATMENT[r.accounting_treatment] ?? r.accounting_treatment}</td>
                  <td className="py-2 pr-4 tabular-nums">{Number(r.cents_per_point).toFixed(4)}</td>
                  <td className="py-2 pr-4"><Badge variant="outline">{r.status}</Badge></td>
                  <td className="py-2 pr-4">{new Date(r.effective_from).toLocaleDateString()}</td>
                  <td className="py-2 text-muted-foreground">{r.basis}{r.approved_by ? ` — ${r.approved_by}${r.approved_on ? `, ${r.approved_on}` : ""}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canWrite && (
          <form
            className="grid gap-3 border-t border-border pt-4 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault()
              submit("rewards.valuation_set", { ...val, cents_per_point: val.cents_per_point.trim(), approved_by: val.approved_by || undefined }, () =>
                setVal({ ...val, cents_per_point: "", basis: "" }),
              )
            }}
          >
            <Field label="Treatment">
              <select className={selectClass} value={val.accounting_treatment} onChange={(e) => setVal({ ...val, accounting_treatment: e.target.value })}>
                {Object.entries(TREATMENT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="CENTS per point (0.0001–1.0000): $0.0099 is 0.9900">
              <Input value={val.cents_per_point} onChange={(e) => setVal({ ...val, cents_per_point: e.target.value })} placeholder="0.6500" inputMode="decimal" required pattern="^(0(\.\d{1,4})?|1(\.0{1,4})?)$" />
            </Field>
            <Field label="Status">
              <select className={selectClass} value={val.status} onChange={(e) => setVal({ ...val, status: e.target.value })}>
                <option value="approved">Approved by the accountant</option>
                <option value="provisional">Provisional</option>
              </select>
            </Field>
            <Field label="Approved by (accountant)">
              <Input value={val.approved_by} onChange={(e) => setVal({ ...val, approved_by: e.target.value })} placeholder="Name, firm" />
            </Field>
            <Field label="Approved on">
              <Input type="date" value={val.approved_on} onChange={(e) => setVal({ ...val, approved_on: e.target.value })} />
            </Field>
            <Field label="Basis (standalone selling price × expected redemption, evidence)">
              <Input value={val.basis} onChange={(e) => setVal({ ...val, basis: e.target.value })} required />
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Request this valuation"}</Button>
            </div>
          </form>
        )}
      </Section>

      {/* ------------------------------------------------------------ award points */}
      {canWrite && (
        <Section
          title="Award points"
          hint="Prizes, promotions, attendance and goodwill. Tournament prizes go in the prize register for 1099 reporting; the player is asked for a W-9 at $600 and reminded at $1,200, and a prize that would take them to $1,800 is held (points reserved) and released automatically when the W-9 arrives. Purchase points come only from the shop and POS."
        >
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!award.player) return setFlash({ kind: "error", text: "Choose the player first." })
              const payload: Record<string, unknown> = {
                user_id: award.player.id,
                points: Number.parseInt(award.points, 10),
                reason: award.reason,
                point_source: award.point_source,
              }
              if (award.tournament_id) payload.tournament_id = award.tournament_id
              if (award.placement) payload.placement = Number.parseInt(award.placement, 10)
              if (award.pool_id) payload.pool_id = award.pool_id
              submit("loyalty.earn", payload, () => setAward({ ...award, points: "", reason: "", placement: "" }))
            }}
          >
            <div className="sm:col-span-3 space-y-2">
              <Field label="Player">
                <div className="flex gap-2">
                  <Input value={award.query} onChange={(e) => setAward({ ...award, query: e.target.value })} placeholder="Username or display name" />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={searching}
                    onClick={() =>
                      startSearch(async () => {
                        const r = await findPlayers(award.query)
                        if (r.error) setFlash({ kind: "error", text: r.error })
                        setAward((a) => ({ ...a, matches: r.players }))
                      })
                    }
                  >
                    {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  </Button>
                </div>
              </Field>
              {award.matches.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {award.matches.map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => setAward({ ...award, player: m, matches: [] })}
                      className="rounded-full border border-border px-3 py-1 text-xs hover:border-primary"
                    >
                      {m.display_name || m.username} {m.username && m.display_name ? <span className="text-muted-foreground">@{m.username}</span> : null}
                    </button>
                  ))}
                </div>
              )}
              {award.player && (
                <p className="text-sm">
                  Awarding to <span className="font-medium">{award.player.display_name || award.player.username}</span>{" "}
                  <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setAward({ ...award, player: null })}>change</button>
                </p>
              )}
            </div>
            <Field label="Kind">
              <select className={selectClass} value={award.point_source} onChange={(e) => setAward({ ...award, point_source: e.target.value })}>
                <option value="tournament_prize">Tournament prize</option>
                <option value="promotion">Promotion</option>
                <option value="attendance">Attendance</option>
                <option value="goodwill">Goodwill</option>
              </select>
            </Field>
            <Field label="Points (1–50,000)">
              <Input value={award.points} onChange={(e) => setAward({ ...award, points: e.target.value })} inputMode="numeric" required />
            </Field>
            <Field label="Reason (the player sees this)">
              <Input value={award.reason} onChange={(e) => setAward({ ...award, reason: e.target.value })} required />
            </Field>
            <Field label="Tournament">
              <select className={selectClass} value={award.tournament_id} onChange={(e) => setAward({ ...award, tournament_id: e.target.value })}>
                <option value="">—</option>
                {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}{t.start_date ? ` · ${t.start_date}` : ""}</option>)}
              </select>
            </Field>
            <Field label="Placement">
              <Input value={award.placement} onChange={(e) => setAward({ ...award, placement: e.target.value })} inputMode="numeric" placeholder="1" />
            </Field>
            <Field label="Paid from pool">
              <select className={selectClass} value={award.pool_id} onChange={(e) => setAward({ ...award, pool_id: e.target.value })}>
                <option value="">MAJH Events (no sponsor)</option>
                {openPools.map((p) => <option key={p.pool_id} value={p.pool_id}>{p.name} · {Number(p.points_remaining).toLocaleString()} left</option>)}
              </select>
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={busy || !award.player}>Request this award</Button>
            </div>
          </form>
        </Section>
      )}

      {/* ------------------------------------------------------------ pools */}
      <Section
        title="Sponsor and venue pools"
        hint="A pool is opened only after its cash is received. The campaign fee (10% on top by default) is MAJH's revenue; the reward funding is held for players and is never revenue (§5.6)."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-2 pr-4 font-medium">Pool</th><th className="py-2 pr-4 text-right font-medium">Funding</th><th className="py-2 pr-4 text-right font-medium">Fee</th><th className="py-2 pr-4 text-right font-medium">Awarded / left</th><th className="py-2 pr-4 font-medium">Status</th><th /></tr>
            </thead>
            <tbody>
              {finance.pools.map((p) => (
                <tr key={p.pool_id} className="border-t border-border">
                  <td className="py-2 pr-4">{p.name}<span className="text-muted-foreground"> · {p.funder_kind === "sponsor" ? sponsors.find((s) => s.id === p.sponsor_id)?.name ?? "sponsor" : tenantNames[p.funder_tenant_id ?? ""] ?? "venue"}</span></td>
                  <td className="py-2 pr-4 text-right tabular-nums">{money(p.reward_funding_cents)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{money(p.campaign_fee_cents)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{Number(p.points_awarded).toLocaleString()} / {Number(p.points_remaining).toLocaleString()}</td>
                  <td className="py-2 pr-4"><Badge variant="outline">{p.status}</Badge></td>
                  <td className="py-2 text-right">
                    {canWrite && p.status === "open" && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => submit("points.pool_close", { pool_id: p.pool_id })}>Close</Button>
                    )}
                  </td>
                </tr>
              ))}
              {finance.pools.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No pools yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {canWrite && (
          <form
            className="grid gap-3 border-t border-border pt-4 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault()
              const payload: Record<string, unknown> = {
                name: pool.name,
                funder_kind: pool.funder_kind,
                reward_funding_cents: fundingCents,
                // The fee is left to the database's policy default (10% on top, §8.2), so the
                // rule lives in one place; the figure shown above is the same calculation.
                cash_received_cents: toCents(pool.cash || "0"),
                cash_received_on: pool.cash_received_on,
                payment_reference: pool.payment_reference,
                unused_terms: pool.unused_terms,
              }
              if (pool.funder_kind === "sponsor" && pool.sponsor_id) payload.sponsor_id = pool.sponsor_id
              if (pool.funder_kind === "venue" && pool.funder_tenant_id) payload.funder_tenant_id = pool.funder_tenant_id
              if (pool.tournament_id) payload.tournament_id = pool.tournament_id
              submit("points.pool_fund", payload, () => setPool({ ...pool, name: "", funding: "", cash: "", payment_reference: "" }))
            }}
          >
            <Field label="Pool name"><Input value={pool.name} onChange={(e) => setPool({ ...pool, name: e.target.value })} required /></Field>
            <Field label="Funded by">
              <select className={selectClass} value={pool.funder_kind} onChange={(e) => setPool({ ...pool, funder_kind: e.target.value })}>
                <option value="sponsor">A sponsor</option>
                <option value="venue">A venue (promotion)</option>
              </select>
            </Field>
            {pool.funder_kind === "sponsor" ? (
              <Field label="Sponsor">
                <select className={selectClass} value={pool.sponsor_id} onChange={(e) => setPool({ ...pool, sponsor_id: e.target.value })} required>
                  <option value="">Choose…</option>
                  {sponsors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
            ) : (
              <Field label="Venue">
                <select className={selectClass} value={pool.funder_tenant_id} onChange={(e) => setPool({ ...pool, funder_tenant_id: e.target.value })} required>
                  <option value="">Choose…</option>
                  {venues.map((x) => <option key={x.venue_tenant_id} value={x.venue_tenant_id}>{x.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Reward funding ($)"><Input value={pool.funding} onChange={(e) => setPool({ ...pool, funding: e.target.value })} inputMode="decimal" required /></Field>
            <Field label={`Campaign fee (10%): ${money(feeCents)}`}>
              <Input value={money(fundingCents + feeCents)} readOnly aria-label="Total the funder pays" />
            </Field>
            <Field label="Cash received ($)"><Input value={pool.cash} onChange={(e) => setPool({ ...pool, cash: e.target.value })} inputMode="decimal" required placeholder={(fundingCents + feeCents) / 100 ? ((fundingCents + feeCents) / 100).toFixed(2) : ""} /></Field>
            <Field label="Received on"><Input type="date" value={pool.cash_received_on} onChange={(e) => setPool({ ...pool, cash_received_on: e.target.value })} required /></Field>
            <Field label="Payment reference"><Input value={pool.payment_reference} onChange={(e) => setPool({ ...pool, payment_reference: e.target.value })} required placeholder="Invoice / transfer id" /></Field>
            <Field label="Tournament (optional)">
              <select className={selectClass} value={pool.tournament_id} onChange={(e) => setPool({ ...pool, tournament_id: e.target.value })}>
                <option value="">—</option>
                {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="Unused funding">
              <select className={selectClass} value={pool.unused_terms} onChange={(e) => setPool({ ...pool, unused_terms: e.target.value })}>
                <option value="sponsor_credit_12m_then_community_pool">Sponsor credit 12 months, then community pool</option>
                <option value="roll_to_next_tournament">Roll to the next tournament</option>
              </select>
            </Field>
            <div className="sm:col-span-3"><Button type="submit" disabled={busy}>Request this pool</Button></div>
          </form>
        )}
      </Section>

      {/* ------------------------------------------------------------ vouchers */}
      <Section title="Vouchers outstanding" hint="Each is a reward a player has claimed and not yet used. Voiding needs two people and returns the points (§7.6).">
        <div className="space-y-2">
          {vouchers.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-sm first:border-0 first:pt-0">
              <span>
                <span className="font-mono">{x.code}</span> · {x.player} · {x.venue} · {x.points.toLocaleString()} pts ({money(x.price_cents)}) · expires {new Date(x.expires_at).toLocaleDateString()}
              </span>
              {canWrite && (
                <span className="flex gap-2">
                  <Input className="h-8 w-48" placeholder="Reason to void" value={voids[x.id] ?? ""} onChange={(e) => setVoids({ ...voids, [x.id]: e.target.value })} />
                  <Button size="sm" variant="outline" disabled={busy || !(voids[x.id] ?? "").trim()} onClick={() => submit("reward.void", { voucher_id: x.id, reason: voids[x.id] })}>Void</Button>
                </span>
              )}
            </div>
          ))}
          {vouchers.length === 0 && <p className="text-sm text-muted-foreground">None outstanding.</p>}
        </div>
      </Section>

      {/* ------------------------------------------------------------ settlement */}
      <Section
        title="What MAJH owes venues"
        hint="Each voucher taken becomes price + tax (+ any fee) owed to the venue. Monthly: open a statement, the venue's owner confirms it, then record the payment (§9)."
      >
        <div className="space-y-1 text-sm">
          {finance.owed.map((o, i) => (
            <p key={i}>
              {tenantNames[o.payee_tenant_id] ?? "Venue"} · {o.status} · {o.lines} line{o.lines === 1 ? "" : "s"} ·{" "}
              <span className="tabular-nums">{money(o.amount_cents)}</span>
              {o.currency && o.currency !== "USD" && o.local_amount_minor != null && (
                <span className="tabular-nums text-muted-foreground"> = {o.currency} {(o.local_amount_minor / 100).toFixed(2)} at the day&apos;s rate</span>
              )}{" "}
              <span className="text-muted-foreground">(tax {money(o.tax_cents)}, {o.settlement_kind === "inter_brand" ? "same company — internal transfer" : "intercompany — invoice"})</span>
            </p>
          ))}
          {finance.owed.length === 0 && <p className="text-muted-foreground">Nothing owed.</p>}
        </div>
        {venues.map((x) => (
          <p key={x.venue_tenant_id} className="text-xs text-muted-foreground">
            Agreement with {x.name}: accepted at {(Number(x.acceptance_rate) * 100).toFixed(0)}% of face value, fee {money(x.fee_cents)} per voucher
            {x.counsel_signoff_on ? `, counsel signed off ${x.counsel_signoff_on}` : ""}.
          </p>
        ))}
        <div className="space-y-3">
          {finance.statements.map((s) => (
            <div key={s.id} className="rounded-lg border border-border p-3 text-sm space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{tenantNames[s.payee_tenant_id] ?? "Venue"} · {s.period_start} – {s.period_end} · {s.lines} voucher{s.lines === 1 ? "" : "s"}</span>
                <Badge variant="outline">{s.status}</Badge>
              </div>
              <p className="tabular-nums text-muted-foreground">
                {money(s.item_cents)} + tax {money(s.tax_cents)}{Number(s.fee_cents) ? ` + fee ${money(s.fee_cents)}` : ""} = <span className="font-medium text-foreground">{money(s.total_cents)}</span>
                {s.paid_on ? ` · paid ${s.paid_on} (${s.payment_reference})` : ""}
                {s.paid_currency && s.paid_currency !== "USD" && s.paid_amount_minor != null
                  ? ` in ${s.paid_currency} ${(s.paid_amount_minor / 100).toFixed(2)}${s.fx_difference_cents ? `, exchange difference ${money(s.fx_difference_cents)}` : ""}`
                  : ""}
              </p>
              {(s.by_currency ?? []).some((c) => c.currency !== "USD") && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Sold in: {(s.by_currency ?? []).map((c) => c.currency === "USD"
                    ? `USD ${money(c.usd_cents)} (${c.lines})`
                    : `${c.currency} ${((c.local_minor ?? 0) / 100).toFixed(2)} = ${money(c.usd_cents)} (${c.lines})`).join(" · ")}
                </p>
              )}
              {s.status === "open" && <p className="text-xs text-muted-foreground">Waiting for the venue&apos;s owner to confirm it in Car Bar Close-out → Rewards.</p>}
              {s.status === "confirmed" && canWrite && s.payer_tenant_id === issuerTenantId && (
                <div className="flex flex-wrap gap-2">
                  <Input type="date" className="h-9 w-40" value={paid[s.id]?.paid_on ?? today()} onChange={(e) => setPaid({ ...paid, [s.id]: { paid_on: e.target.value, payment_reference: paid[s.id]?.payment_reference ?? "" } })} />
                  <Input className="h-9 w-56" placeholder="Transfer reference" value={paid[s.id]?.payment_reference ?? ""} onChange={(e) => setPaid({ ...paid, [s.id]: { ...paid[s.id], paid_on: paid[s.id]?.paid_on ?? today(), payment_reference: e.target.value } })} />
                  {(s.by_currency ?? []).some((c) => c.currency !== "USD") && (
                    <>
                      <select
                        className={selectClass + " h-9 w-28"}
                        value={paid[s.id]?.currency ?? "USD"}
                        onChange={(e) => {
                          const cur = e.target.value
                          const only = (s.by_currency ?? []).length === 1 ? (s.by_currency ?? [])[0] : null
                          setPaid({ ...paid, [s.id]: { paid_on: paid[s.id]?.paid_on ?? today(), payment_reference: paid[s.id]?.payment_reference ?? "", currency: cur,
                            amount: cur !== "USD" && only?.currency === cur && only.local_minor != null ? (only.local_minor / 100).toFixed(2) : "" } })
                        }}
                      >
                        {["USD", ...new Set((s.by_currency ?? []).map((c) => c.currency).filter((c) => c !== "USD"))].map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                      {(paid[s.id]?.currency ?? "USD") !== "USD" && (
                        <Input className="h-9 w-32" inputMode="decimal" placeholder="Amount paid" value={paid[s.id]?.amount ?? ""}
                          onChange={(e) => setPaid({ ...paid, [s.id]: { ...paid[s.id], paid_on: paid[s.id]?.paid_on ?? today(), payment_reference: paid[s.id]?.payment_reference ?? "", amount: e.target.value } })} />
                      )}
                    </>
                  )}
                  <Button
                    size="sm"
                    disabled={busy || !(paid[s.id]?.payment_reference ?? "").trim()
                      || ((paid[s.id]?.currency ?? "USD") !== "USD" && !(Number(paid[s.id]?.amount) > 0))}
                    onClick={() => {
                      const cur = paid[s.id]?.currency ?? "USD"
                      submit("settlement.statement_paid", {
                        statement_id: s.id, paid_on: paid[s.id]?.paid_on ?? today(), payment_reference: paid[s.id]?.payment_reference,
                        ...(cur !== "USD" ? { paid_currency: cur, paid_amount_minor: Math.round(Number(paid[s.id]?.amount) * 100) } : {}),
                      })
                    }}
                  >
                    Record payment
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
        {canWrite && venues.length > 0 && (
          <form
            className="grid gap-3 border-t border-border pt-4 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault()
              submit("settlement.statement_open", stmt)
            }}
          >
            <Field label="Venue">
              <select className={selectClass} value={stmt.payee_tenant_id} onChange={(e) => setStmt({ ...stmt, payee_tenant_id: e.target.value })}>
                {venues.map((x) => <option key={x.venue_tenant_id} value={x.venue_tenant_id}>{x.name}</option>)}
              </select>
            </Field>
            <Field label="From"><Input type="date" value={stmt.period_start} onChange={(e) => setStmt({ ...stmt, period_start: e.target.value })} required /></Field>
            <Field label="To"><Input type="date" value={stmt.period_end} onChange={(e) => setStmt({ ...stmt, period_end: e.target.value })} required /></Field>
            <div className="flex items-end"><Button type="submit" disabled={busy} className="w-full">Open statement</Button></div>
          </form>
        )}
      </Section>

      {/* ------------------------------------------------------------ prize register */}
      <Section
        title="Prize register"
        hint={`Tournament prize points per player, per paying company, per year, at 1¢ a point. 1099-MISC box 3 threshold for 2026: $2,000; flagged at 75%. W-9 (${finance.w9_policy?.decision_ref ?? "D-018"}): asked at ${money(finance.w9_policy?.request_cents ?? 60000)}, reminded at ${money(finance.w9_policy?.reminder_cents ?? 120000)}; from ${money(finance.w9_policy?.required_cents ?? 180000)} a prize is held until the W-9 is on file, then released into the player's balance automatically (§6, D-019).`}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-2 pr-4 font-medium">Player</th><th className="py-2 pr-4 font-medium">Year</th><th className="py-2 pr-4 text-right font-medium">Prizes</th><th className="py-2 pr-4 text-right font-medium">Value</th><th className="py-2 pr-4 font-medium">Reporting</th><th className="py-2 font-medium">W-9</th></tr>
            </thead>
            <tbody>
              {finance.prizes.map((p) => (
                <tr key={`${p.user_id}-${p.tax_year}`} className="border-t border-border">
                  <td className="py-2 pr-4">{playerNames[p.user_id] ?? p.user_id.slice(0, 8)}</td>
                  <td className="py-2 pr-4">{p.tax_year}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{p.prizes}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{money(p.total_fmv_cents)} <span className="text-muted-foreground">of {money(p.threshold_cents)}</span></td>
                  <td className="py-2 pr-4"><Badge variant="outline" className={p.reporting_status === "reportable" ? "border-destructive/30 text-destructive" : p.reporting_status === "approaching" ? "border-amber-500/30 text-amber-600" : ""}>{p.reporting_status}</Badge></td>
                  <td className="py-2">
                    {p.w9_on_file ? (
                      "on file"
                    ) : p.w9_stage === "required" ? (
                      <Badge variant="outline" className="border-destructive/30 text-destructive">required — prizes held</Badge>
                    ) : p.w9_stage === "reminder" ? (
                      <Badge variant="outline" className="border-amber-500/30 text-amber-600">reminded</Badge>
                    ) : p.w9_stage === "request" ? (
                      <Badge variant="outline">asked</Badge>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
              {finance.prizes.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No prizes awarded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Section>

      {/* ------------------------------------------------------------ held prizes */}
      <Section
        title="Held prizes"
        hint="W-9 holds: the player's W-9 is not on file; the prize lands in their balance the moment it arrives. Foreign holds: the player filed a W-8BEN, so US-source prizes carry 30% withholding unless a CPA confirms remote play is foreign-source (D-021); release one only after saying how the 30% was handled. Points stay reserved in the pool. Releasing or cancelling needs a second person (Inbox)."
      >
        <div className="space-y-2 text-sm">
          {(finance.prize_holds ?? []).map((h) => (
            <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 first:border-0 first:pt-0">
              <span>
                <span className="font-medium">{h.player ?? playerNames[h.user_id] ?? h.user_id.slice(0, 8)}</span> · {h.points.toLocaleString()} points ·{" "}
                <span className="text-muted-foreground">{h.description}</span>
                <span className="block text-xs text-muted-foreground">
                  {h.hold_kind === "foreign" && <Badge variant="outline" className="mr-2 border-sky-500/30 text-sky-600">W-8BEN</Badge>}
                  {h.status === "held" ? h.held_reason : h.status === "released"
                    ? `Released ${new Date(h.released_at ?? "").toLocaleDateString()} (${h.release_note ?? "W-9 on file"})`
                    : `Cancelled: ${h.cancel_reason}`}
                </span>
              </span>
              {h.status === "held" ? (
                canWrite ? (
                  <span className="flex flex-wrap gap-2">
                    {h.hold_kind === "foreign" && (
                      <>
                        <Input className="h-8 w-64" placeholder="How the 30% was handled (prepaid ref, treaty, CPA…)" value={holdRelease[h.id] ?? ""} onChange={(e) => setHoldRelease({ ...holdRelease, [h.id]: e.target.value })} />
                        <Button size="sm" disabled={busy || (holdRelease[h.id] ?? "").trim().length < 10}
                          onClick={() => submit("loyalty.prize_hold_release", { hold_id: h.id, how_withholding_handled: holdRelease[h.id] }, () => setHoldRelease({ ...holdRelease, [h.id]: "" }))}>
                          Release prize
                        </Button>
                      </>
                    )}
                    <Input className="h-8 w-56" placeholder="Why cancel (wrong player…)" value={holdCancel[h.id] ?? ""} onChange={(e) => setHoldCancel({ ...holdCancel, [h.id]: e.target.value })} />
                    <Button size="sm" variant="outline" disabled={busy || (holdCancel[h.id] ?? "").trim().length < 5}
                      onClick={() => submit("loyalty.prize_hold_cancel", { hold_id: h.id, reason: holdCancel[h.id] }, () => setHoldCancel({ ...holdCancel, [h.id]: "" }))}>
                      Cancel prize
                    </Button>
                  </span>
                ) : <Badge variant="outline" className="border-amber-500/30 text-amber-600">held</Badge>
              ) : (
                <Badge variant="outline">{h.status}</Badge>
              )}
            </div>
          ))}
          {(finance.prize_holds ?? []).length === 0 && <p className="text-muted-foreground">No prizes are held.</p>}
        </div>
      </Section>

      <p className="text-xs text-muted-foreground">
        {finance.policy ? `${finance.policy.key} v${finance.policy.version} (${finance.policy.status}).` : ""} Approvals:{" "}
        <Link href="/dashboard/admin/inbox" className="text-primary hover:underline">Inbox</Link>. Venue side: Car Bar Close-out → Rewards.
      </p>
    </div>
  )
}
