"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Clock, FileText, Gift, Hourglass, Loader2, MapPin, Ticket } from "lucide-react"

/*
  REWARDS-001 for the player. Points are spent only through a claim the
  player proposes and a MAJH owner or manager approves (§7.2). The client
  never decides anything: it sends the request to /api/intents and shows
  the database's answer in its own words.
*/

export type Voucher = {
  id: string
  code: string
  status: "issued" | "redeemed" | "expired" | "void"
  points: number
  reward: string
  venue: string | null
  price_cents: number
  expires_at: string
  ended_at: string | null
}

export type HistoryRow = {
  id: string
  amount: number
  point_source: string
  description: string | null
  valuation_status: "pending" | "provisional" | "approved" | null
  created_at: string
}

export type MyRewards = {
  balance: number
  redeemable: number
  pending: number
  vouchers: Voucher[]
  history: HistoryRow[]
  w9?: W9Status | null
  /** Prize points waiting for the player's W-9 (migration 103). */
  held?: number
  held_prizes?: { id: string; points: number; description: string; created_at: string }[]
  policy: { key: string; version: string } | null
}

/** The player's W-9 position for this year (REWARDS-001 §6, decision D-018). */
export type W9Status = {
  tax_year: number
  prize_total_cents: number
  on_file: boolean
  stage: "none" | "request" | "reminder" | "required" | "on_file" | "no_policy"
  request_cents: number | null
  reminder_cents: number | null
  required_cents: number | null
}

const usd = (cents: number | null | undefined) =>
  ((cents ?? 0) / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })

/*
  Asked at $600, reminded at $1,200, and at $1,800 a prize waits until the
  W-9 is on file, so nobody reaches the $2,000 1099-MISC threshold without
  one. The database enforces the hold; this only tells the player in time.
*/
function W9Banner({ w9 }: { w9: W9Status }) {
  if (w9.stage === "none" || w9.stage === "on_file" || w9.stage === "no_policy") return null
  const urgent = w9.stage !== "request"
  return (
    <div
      className={`flex items-start gap-3 rounded-xl border p-4 ${
        urgent ? "border-amber-500/40 bg-amber-500/10" : "border-primary/30 bg-primary/5"
      }`}
    >
      <FileText className={`mt-0.5 h-5 w-5 shrink-0 ${urgent ? "text-amber-600" : "text-primary"}`} />
      <div className="space-y-1 text-sm">
        <p className="font-medium text-foreground">
          {w9.stage === "request" && "Please submit a W-9 for your prizes"}
          {w9.stage === "reminder" && "Reminder: we still need your W-9"}
          {w9.stage === "required" && "A W-9 is required before your next prize"}
        </p>
        <p className="text-muted-foreground">
          Your tournament prizes for {w9.tax_year} total {usd(w9.prize_total_cents)}. Prizes are reported to the IRS once
          they reach the reporting threshold, so we need a W-9 on file. Once your prizes reach {usd(w9.required_cents)},
          further prizes are held until it is.
        </p>
        <Link href="/dashboard/settings/verification" className="inline-block font-medium text-primary underline">
          Submit your W-9
        </Link>
      </div>
    </div>
  )
}

export type CatalogReward = {
  id: string
  name: string
  description: string | null
  points_price: number
  price_cents: number
  is_alcohol: boolean
  venue: string | null
  venue_tenant_id: string
  issuer_tenant_id: string
}

export type WaitingClaim = { id: string; catalog_id: string; created_at: string }

const DAILY_CAP = 5000 // REWARDS-001 §7.3: 5,000 points ($50) a day

const SOURCE_LABEL: Record<string, string> = {
  purchase: "Purchase",
  attendance: "Attendance",
  promotion: "Promotion",
  goodwill: "From the team",
  tournament_prize: "Tournament prize",
  value_return: "Returned from a voucher",
  correction: "Correction",
  shop_redemption: "Spent in the shop",
  reward_claim: "Reward claimed",
}

const VOUCHER_STYLE: Record<Voucher["status"], string> = {
  issued: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  redeemed: "bg-muted text-muted-foreground",
  expired: "bg-muted text-muted-foreground",
  void: "bg-muted text-muted-foreground",
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
const daysLeft = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)

export default function RewardsClient({
  userId,
  issuerTenantId,
  mine,
  catalog,
  waiting,
}: {
  userId: string
  issuerTenantId: string
  mine: MyRewards
  catalog: CatalogReward[]
  waiting: WaitingClaim[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  const waitingFor = useMemo(() => new Map(waiting.map((w) => [w.catalog_id, w])), [waiting])
  const claimedToday = useMemo(() => {
    const today = new Date().toDateString()
    return mine.history
      .filter((h) => h.point_source === "reward_claim" && new Date(h.created_at).toDateString() === today)
      .reduce((s, h) => s + Math.abs(h.amount), 0)
  }, [mine.history])
  const live = mine.vouchers.filter((v) => v.status === "issued")
  const past = mine.vouchers.filter((v) => v.status !== "issued")

  function claim(reward: CatalogReward) {
    const key = `claim-${reward.id}-${crypto.randomUUID()}`
    setBusy(reward.id)
    setMessage(null)
    start(async () => {
      try {
        const res = await fetch("/api/intents", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // A fresh key per press; the button is disabled while a request is in flight,
            // and a retry of this same request (network) reuses it.
            "idempotency-key": key,
          },
          body: JSON.stringify({
            tenant_id: issuerTenantId,
            type: "reward.claim",
            channel: "web",
            payload: { user_id: userId, catalog_id: reward.id },
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (res.status === 202) {
          setMessage({ kind: "ok", text: `Requested ${reward.name}. A MAJH team member approves it, then your voucher code appears here.` })
        } else if (res.status === 201) {
          setMessage({ kind: "ok", text: `${reward.name} is yours. Your voucher code is below.` })
        } else {
          const problems: string[] = body?.intent?.validation?.problems ?? []
          setMessage({ kind: "error", text: problems.join("; ") || body?.outcome || body?.error || "That could not be requested." })
        }
      } catch {
        setMessage({ kind: "error", text: "No connection. Nothing was requested; try again." })
      } finally {
        setBusy(null)
        router.refresh()
      }
    })
  }

  function withdraw(w: WaitingClaim) {
    setBusy(w.id)
    start(async () => {
      try {
        const res = await fetch(`/api/intents/${w.id}`, { method: "DELETE" })
        const body = await res.json().catch(() => ({}))
        setMessage(res.ok ? { kind: "ok", text: "Request withdrawn. Your points were never spent." } : { kind: "error", text: body?.error ?? "Could not withdraw it." })
      } finally {
        setBusy(null)
        router.refresh()
      }
    })
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-foreground">MAJH Points & Rewards</h2>
        <p className="text-muted-foreground">100 points = $1 of rewards. Points are not cash and cannot be withdrawn or transferred.</p>
      </div>

      {mine.w9 && <W9Banner w9={mine.w9} />}

      {/* Balance */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-5 sm:col-span-1">
          <p className="text-sm font-medium text-muted-foreground">Ready to spend</p>
          <p className="mt-1 text-4xl font-bold text-primary tabular-nums">{mine.redeemable.toLocaleString()}</p>
          <p className="mt-1 text-xs text-muted-foreground">MAJH Points · worth {money(mine.redeemable)} in rewards</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <Hourglass className="h-3.5 w-3.5" /> Pending
          </p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-foreground">{(mine.pending + (mine.held ?? 0)).toLocaleString()}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Points from purchases are confirmed once their value is approved. They are yours; they just cannot be spent yet.
          </p>
          {(mine.held ?? 0) > 0 && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
              {(mine.held ?? 0).toLocaleString()} prize points are waiting for your W-9. They are added to your balance automatically
              the moment it is on file.{" "}
              <Link href="/dashboard/settings/verification" className="underline">Submit your W-9</Link>
            </p>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-sm font-medium text-muted-foreground">Total balance</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-foreground">{mine.balance.toLocaleString()}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Rewards today: {claimedToday.toLocaleString()} of {DAILY_CAP.toLocaleString()} points
          </p>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            message.kind === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "border-destructive/30 bg-destructive/10 text-destructive"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Vouchers */}
      {live.length > 0 && (
        <div>
          <h3 className="mb-4 text-lg font-semibold text-foreground">Your vouchers</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {live.map((v) => {
              const left = daysLeft(v.expires_at)
              return (
                <div key={v.id} className="rounded-xl border-2 border-dashed border-primary/40 bg-card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-foreground">{v.reward}</p>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="h-3 w-3" /> {v.venue ?? "Participating venue"} · item and tax covered
                      </p>
                    </div>
                    <Ticket className="h-5 w-5 shrink-0 text-primary/60" />
                  </div>
                  <p className="mt-4 text-center font-mono text-3xl font-bold tracking-[0.3em] text-primary">{v.code}</p>
                  <p className={`mt-3 flex items-center justify-center gap-1 text-xs ${left <= 7 ? "text-amber-600" : "text-muted-foreground"}`}>
                    <Clock className="h-3 w-3" />
                    {left > 0 ? `Valid ${left} more day${left === 1 ? "" : "s"} (until ${day(v.expires_at)})` : "Expires today"}
                  </p>
                  <p className="mt-2 text-center text-xs text-muted-foreground">
                    Show this code at the bar. One use. Unused value returns to your points.
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Reward list */}
      <div>
        <h3 className="mb-1 text-lg font-semibold text-foreground">Rewards</h3>
        <p className="mb-4 text-sm text-muted-foreground">
          Each reward is one item at the venue shown, with its sales tax included. A MAJH team member approves each claim.
        </p>
        {catalog.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No rewards are listed yet. Your points keep — they do not expire.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {catalog.map((r) => {
              const w = waitingFor.get(r.id)
              const short = r.points_price > mine.redeemable
              const overCap = claimedToday + r.points_price > DAILY_CAP
              return (
                <div key={r.id} className="flex items-start gap-4 rounded-xl border border-border bg-card p-5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary">
                    <Gift className="h-5 w-5 text-primary" />
                  </div>
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-medium text-foreground">{r.name}</h4>
                      {r.is_alcohol && <Badge variant="outline" className="text-[10px]">21+ · ID checked</Badge>}
                    </div>
                    {r.description && <p className="text-xs text-muted-foreground">{r.description}</p>}
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <MapPin className="h-3 w-3" /> {r.venue ?? "Participating venue"} · {money(r.price_cents)} value
                    </p>
                    <div className="flex items-center justify-between pt-2">
                      <span className="text-sm font-semibold text-primary">{r.points_price.toLocaleString()} pts</span>
                      {w ? (
                        <span className="flex items-center gap-2">
                          <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-600">Waiting for approval</Badge>
                          <button className="text-xs text-muted-foreground underline" disabled={pending} onClick={() => withdraw(w)}>
                            withdraw
                          </button>
                        </span>
                      ) : (
                        <Button size="sm" disabled={pending || short || overCap} onClick={() => claim(r)}>
                          {busy === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : short ? "Not enough points yet" : overCap ? "Daily limit reached" : "Claim"}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* How points work */}
      <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground space-y-2">
        <h3 className="text-base font-semibold text-foreground">How MAJH Points work</h3>
        <p>You earn points from eligible events, purchases, promotions and tournament placings; the points for each are shown before you take part or buy.</p>
        <p>Points do not expire. A voucher is valid for 90 days; we remind you before it runs out, and if it is not used its value comes back as points.</p>
        <p>Points and vouchers are not cash, cannot be withdrawn, transferred or sold, and are used only for rewards on this list and in the MAJH shop.</p>
        {mine.policy && <p className="text-xs">Program terms: {mine.policy.key} v{mine.policy.version}.</p>}
      </div>

      {/* History */}
      <div>
        <h3 className="mb-4 text-lg font-semibold text-foreground">History</h3>
        {mine.history.length === 0 && past.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No points activity yet.</div>
        ) : (
          <div className="rounded-xl border border-border bg-card">
            {mine.history.map((h, i) => (
              <div key={h.id} className={`flex items-center justify-between gap-3 px-5 py-3 ${i < mine.history.length - 1 ? "border-b border-border" : ""}`}>
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">{h.description || SOURCE_LABEL[h.point_source] || h.point_source}</p>
                  <p className="text-xs text-muted-foreground">
                    {SOURCE_LABEL[h.point_source] ?? h.point_source} · {day(h.created_at)}
                    {h.amount > 0 && h.valuation_status === "pending" ? " · pending" : ""}
                  </p>
                </div>
                <span className={`shrink-0 text-sm font-medium tabular-nums ${h.amount > 0 ? "text-primary" : "text-muted-foreground"}`}>
                  {h.amount > 0 ? "+" : ""}
                  {h.amount.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
        {past.length > 0 && (
          <div className="mt-4 space-y-2">
            {past.map((v) => (
              <div key={v.id} className="flex items-center justify-between rounded-lg border border-border px-4 py-2 text-sm">
                <span className="text-foreground">
                  {v.reward} <span className="font-mono text-xs text-muted-foreground">{v.code}</span>
                </span>
                <Badge variant="outline" className={VOUCHER_STYLE[v.status]}>
                  {v.status}
                  {v.ended_at ? ` ${day(v.ended_at)}` : ""}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
