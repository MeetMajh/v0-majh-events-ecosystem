"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

/*
  Platform admins edit the video retention rules (core.media_retention_rules, migration 190) through
  public.retention_rule_set: one row per plan, one for people with no business, and optional per-business terms. Every
  save needs a reason and is logged; a plan's public feature line ("N hours of MAJH-hosted video kept") follows by itself.
*/
export type Rule = {
  id: string; plan_slug: string | null; tenant_id: string | null; label: string | null; price_monthly_cents: number | null
  hot_minutes: number; hot_days: number; archive_days: number; notice_gap_days: number
  keep_first_days: number; keep_second_days: number; keep_later_days: number; forever_from_keep: number
  clip_exempt_seconds: number; source: string; updated_at: string
}

const FIELDS: Array<{ key: keyof Rule; label: string; help: string; hours?: boolean }> = [
  { key: "hot_minutes", label: "Hours kept on Mux", help: "at once; short clips don't count", hours: true },
  { key: "hot_days", label: "Days hot", help: "without a play, then archived" },
  { key: "archive_days", label: "Days archived", help: "then the first deletion notice" },
  { key: "notice_gap_days", label: "Days between notices", help: "and from the second notice to deletion" },
  { key: "keep_first_days", label: "First keep adds", help: "days" },
  { key: "keep_second_days", label: "Second keep adds", help: "days" },
  { key: "keep_later_days", label: "Each later keep adds", help: "days" },
  { key: "forever_from_keep", label: "Keep forever from prompt", help: "number" },
  { key: "clip_exempt_seconds", label: "Clips up to (seconds)", help: "don't count toward hours" },
]

export function RetentionRulesEditor({ rules }: { rules: Rule[] }) {
  return (
    <div className="space-y-4">
      {rules.map((r) => <RuleCard key={r.id} rule={r} />)}
    </div>
  )
}

function RuleCard({ rule }: { rule: Rule }) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => [f.key, String(f.hours ? Number(rule[f.key]) / 60 : rule[f.key])])))
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const changed = FIELDS.some((f) => values[f.key] !== String(f.hours ? Number(rule[f.key]) / 60 : rule[f.key]))

  async function save() {
    setBusy(true)
    setNote(null)
    const payload: Record<string, number> = {}
    for (const f of FIELDS) {
      const n = Number(values[f.key])
      if (!Number.isFinite(n) || n < 0) { setNote(`${f.label}: enter a number.`); setBusy(false); return }
      payload[f.key] = f.hours ? Math.round(n * 60) : Math.round(n)
    }
    const { data, error } = await createClient().rpc("retention_rule_set", {
      p_plan: rule.plan_slug, p_tenant: rule.plan_slug ? null : rule.tenant_id, p_values: payload, p_reason: reason,
    })
    const res = data as { ok?: boolean; reason?: string } | null
    if (error || !res?.ok) setNote(error?.message ?? (res?.reason === "reason_required" ? "Say why you're changing it." : res?.reason ?? "Not saved."))
    else { setNote("Saved."); setReason(""); router.refresh() }
    setBusy(false)
  }

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {rule.label ?? rule.plan_slug ?? "Business"}
          {rule.price_monthly_cents != null && <span className="ml-2 text-sm font-normal text-muted-foreground">${(rule.price_monthly_cents / 100).toFixed(0)} a month</span>}
        </p>
        <p className="text-xs text-muted-foreground">Last set {new Date(rule.updated_at).toLocaleDateString()}: {rule.source}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1">
            <Label htmlFor={`${rule.id}-${f.key}`} className="text-xs">{f.label}</Label>
            <Input id={`${rule.id}-${f.key}`} inputMode="decimal" value={values[f.key]}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
            <p className="text-[11px] text-muted-foreground">{f.help}</p>
          </div>
        ))}
      </div>
      {changed && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[240px] flex-1 space-y-1">
            <Label htmlFor={`${rule.id}-reason`} className="text-xs">Why (kept in the change log)</Label>
            <Input id={`${rule.id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. storage costs reviewed, Q1 2027" />
          </div>
          <Button onClick={save} disabled={busy || !reason.trim()}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      )}
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}
