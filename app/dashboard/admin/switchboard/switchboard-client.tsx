"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { StreamingHealth } from "@/components/admin/streaming-health"
import { DiscordSetup } from "@/components/admin/discord-setup"
import type { ProviderRow, Switchboard, SwitchClass, SwitchRow } from "@/lib/switches"

/*
  SUB-002. Three kinds of change, all intents under the home business (board.home_tenant):
    switch.set           on/off for a non-gated feature, a provider's monthly cap, or revoking an approval
    switch.gated_enable  approve a gated feature on a document; a second person approves in the Inbox
  The database decides; this screen only proposes and shows the answer.
*/

const CLASS_LABEL: Record<SwitchClass, string> = {
  free_idle: "Free when idle",
  metered: "Pay per use (capped)",
  fixed_idle: "Monthly fixed cost",
  gated: "Needs approval",
}
const CATEGORY_LABEL: Record<string, string> = {
  events: "Events",
  financial: "Money",
  platform: "Platform",
  commerce: "Marketplace",
  tstream: "T-STREAM",
  monetization: "Monetization",
  growth: "Growth",
  music: "Music",
}
const usd = (minor: number) => `$${(minor / 100).toFixed(2)}`

type Flash = { kind: "ok" | "error"; text: string } | null

export default function SwitchboardClient({ board }: { board: Switchboard }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const [flash, setFlash] = useState<Flash>(null)
  const [reasonFor, setReasonFor] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [approveFor, setApproveFor] = useState<string | null>(null)
  const [doc, setDoc] = useState({ document_kind: "founder", document_ref: "", context_id: "", note: "" })
  const [capDraft, setCapDraft] = useState<Record<string, string>>({})

  const groups = useMemo(() => {
    const m = new Map<string, SwitchRow[]>()
    for (const s of board.switches) m.set(s.category, [...(m.get(s.category) ?? []), s])
    return Array.from(m.entries())
  }, [board.switches])

  function propose(type: "switch.set" | "switch.gated_enable", payload: Record<string, unknown>, done: string) {
    setFlash(null)
    start(async () => {
      try {
        const res = await fetch("/api/intents", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": `${type}-${crypto.randomUUID()}` },
          body: JSON.stringify({ tenant_id: board.home_tenant, type, channel: "web", payload }),
        })
        const body = await res.json().catch(() => ({}))
        const problems: string[] = body?.intent?.validation?.problems ?? []
        if (res.status === 201 || res.status === 202) {
          setFlash({ kind: "ok", text: res.status === 202 ? `${done} A second person approves it in the Inbox.` : done })
          setReasonFor(null)
          setReason("")
          setApproveFor(null)
        } else {
          setFlash({ kind: "error", text: problems.join("; ") || body?.error || "Refused." })
        }
      } catch {
        setFlash({ kind: "error", text: "Could not reach the server. Nothing was changed." })
      } finally {
        router.refresh()
      }
    })
  }

  const toggle = (s: SwitchRow) =>
    propose(
      "switch.set",
      { feature_key: s.feature_key, state: s.state === "on" ? "off" : "on", reason: reason.trim() },
      `${s.name} turned ${s.state === "on" ? "off" : "on"}.`,
    )

  const approve = (s: SwitchRow) => {
    const payload: Record<string, unknown> = {
      feature_key: s.feature_key,
      document_kind: doc.document_kind,
      document_ref: doc.document_ref.trim(),
    }
    if (doc.context_id.trim()) payload.context_id = doc.context_id.trim()
    if (doc.note.trim()) payload.note = doc.note.trim()
    propose("switch.gated_enable", payload, `Approval for ${s.name} recorded.`)
  }

  const revoke = (s: SwitchRow, approvalId: string) =>
    propose("switch.set", { revoke_approval_id: approvalId, reason: "revoked on the switchboard" }, `Approval for ${s.name} revoked.`)

  const setCap = (p: ProviderRow) => {
    const dollars = Number(capDraft[p.provider])
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setFlash({ kind: "error", text: "Enter the new monthly cap in dollars, above zero." })
      return
    }
    propose(
      "switch.set",
      { provider: p.provider, cap_minor: Math.round(dollars * 100), reason: "cap changed on the switchboard" },
      `${p.label} cap set to ${usd(Math.round(dollars * 100))} a month.`,
    )
  }

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-foreground">Switchboard</h1>
        <p className="text-sm text-muted-foreground">
          Every feature is built. This is where the platform decides which ones run, how much each paid service may
          spend this month ({board.month.slice(0, 7)}), and who approved the features that need a document.
        </p>
      </div>

      <StreamingHealth />
      <DiscordSetup />

      {flash && (
        <div
          role="status"
          className={
            flash.kind === "ok"
              ? "rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm"
              : "rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
          }
        >
          {flash.text}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Monthly spending caps</h2>
        <p className="text-sm text-muted-foreground">
          At 80% an alert goes out. At the cap, that service&apos;s features stop for the rest of the month. Raising the
          cap above this month&apos;s spend turns them back on straight away.
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          {board.providers.map((p) => {
            const pct = Math.min(100, Math.round((p.month_spend_minor / p.cap_minor) * 100))
            return (
              <div key={p.provider} className="space-y-2 rounded-lg border p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{p.label}</span>
                  {p.tripped ? <Badge variant="destructive">Cap reached</Badge> : pct >= 80 ? <Badge variant="secondary">Near cap</Badge> : null}
                </div>
                <div className="text-sm text-muted-foreground">
                  {usd(p.month_spend_minor)} of {usd(p.cap_minor)} this month
                </div>
                <div className="h-2 w-full overflow-hidden rounded bg-muted" aria-label={`${pct}% of cap used`}>
                  <div className={p.tripped ? "h-2 bg-destructive" : "h-2 bg-primary"} style={{ width: `${pct}%` }} />
                </div>
                <div className="flex gap-2">
                  <Input
                    inputMode="decimal"
                    placeholder={`New cap, e.g. ${(p.cap_minor / 100).toFixed(0)}`}
                    value={capDraft[p.provider] ?? ""}
                    onChange={(e) => setCapDraft({ ...capDraft, [p.provider]: e.target.value })}
                    aria-label={`New monthly cap for ${p.label} in dollars`}
                  />
                  <Button size="sm" variant="outline" disabled={busy || !capDraft[p.provider]} onClick={() => setCap(p)}>
                    Set
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {groups.map(([category, rows]) => (
        <section key={category} className="space-y-3">
          <h2 className="text-lg font-semibold">{CATEGORY_LABEL[category] ?? category}</h2>
          <div className="divide-y rounded-lg border">
            {rows.map((s) => (
              <div key={s.feature_key} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{s.name}</span>
                      <Badge variant="outline">{CLASS_LABEL[s.class]}</Badge>
                      {s.running ? <Badge>Running</Badge> : <Badge variant="secondary">Not running</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {s.reason}
                      {s.gate_scope === "event" && ` · each event needs its ${s.event_document_kind}`}
                    </div>
                  </div>

                  {s.class === "gated" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setApproveFor(approveFor === s.feature_key ? null : s.feature_key)
                        setDoc({
                          document_kind: s.gate_scope === "event" ? s.event_document_kind ?? "licence" : "founder",
                          document_ref: "",
                          context_id: "",
                          note: "",
                        })
                      }}
                    >
                      Record an approval
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant={s.state === "on" ? "outline" : "default"}
                      disabled={busy}
                      onClick={() => {
                        setReasonFor(reasonFor === s.feature_key ? null : s.feature_key)
                        setReason("")
                      }}
                    >
                      Turn {s.state === "on" ? "off" : "on"}
                    </Button>
                  )}
                </div>

                {reasonFor === s.feature_key && (
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="max-w-md"
                      placeholder="Why (kept on the record)"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <Button size="sm" disabled={busy || !reason.trim()} onClick={() => toggle(s)}>
                      Confirm: turn {s.state === "on" ? "off" : "on"}
                    </Button>
                  </div>
                )}

                {approveFor === s.feature_key && (
                  <div className="grid gap-2 md:grid-cols-4">
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      value={doc.document_kind}
                      onChange={(e) => setDoc({ ...doc, document_kind: e.target.value })}
                      aria-label="Kind of document"
                    >
                      <option value="founder">Founder sign-off</option>
                      <option value="counsel">Counsel memo</option>
                      <option value="licence">Licence</option>
                      <option value="permit">Permit</option>
                    </select>
                    <Input
                      placeholder="Document reference (number, memo title, sign-off note)"
                      value={doc.document_ref}
                      onChange={(e) => setDoc({ ...doc, document_ref: e.target.value })}
                    />
                    {s.gate_scope === "event" && (
                      <Input
                        placeholder="Event id (leave empty for platform-wide)"
                        value={doc.context_id}
                        onChange={(e) => setDoc({ ...doc, context_id: e.target.value })}
                      />
                    )}
                    <Button size="sm" disabled={busy || !doc.document_ref.trim()} onClick={() => approve(s)}>
                      Propose approval
                    </Button>
                  </div>
                )}

                {s.approvals.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {s.approvals.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center gap-2">
                        <span>
                          {a.context_id ? `Event ${a.context_id.slice(0, 8)}…` : "Platform-wide"} · {a.document_kind}:{" "}
                          {a.document_ref} · {new Date(a.created_at).toLocaleDateString()}
                        </span>
                        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy} onClick={() => revoke(s, a.id)}>
                          Revoke
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
