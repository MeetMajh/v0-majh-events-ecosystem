"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

/*
  The seller's name, address and customer-service contact (migration 267): what banks and card networks look for in the footer, the terms
  and the refund page. Read with site_business_info(), changed with site_business_info_set (platform admins, reason, logged).
*/
type Info = { legal_name: string | null; address: string | null; email: string | null; phone: string | null }
const FIELDS: Array<{ key: keyof Info; label: string; placeholder: string }> = [
  { key: "legal_name", label: "Legal name of the seller", placeholder: "MAJH EVENTS LLC" },
  { key: "address", label: "Postal address", placeholder: "Building, street, town, country" },
  { key: "email", label: "Customer-service e-mail", placeholder: "support@..." },
  { key: "phone", label: "Customer-service phone", placeholder: "+1 246 ..." },
]
const REASONS: Record<string, string> = {
  platform_admins_only: "Only platform admins can change these.", reason_required: "Say why (a few words).", bad_email: "That e-mail address doesn't look right.",
  legal_name_required: "The legal name can't be empty.", too_long: "That's too long.",
}

export function BusinessInfoEditor() {
  const [info, setInfo] = useState<Info | null>(null)
  const [form, setForm] = useState<Info>({ legal_name: "", address: "", email: "", phone: "" })
  const [reason, setReason] = useState("")
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void createClient().rpc("site_business_info").then(({ data }) => {
      const d = data as Info | null
      if (d) { setInfo(d); setForm({ legal_name: d.legal_name ?? "", address: d.address ?? "", email: d.email ?? "", phone: d.phone ?? "" }) }
    })
  }, [])
  async function save() {
    setBusy(true); setNote(null)
    const { data, error } = await createClient().rpc("site_business_info_set", { p_values: form, p_reason: reason })
    setBusy(false)
    const r = data as { ok: boolean; reason?: string; changed?: number; info?: Info } | null
    if (error || !r?.ok) { setNote(error?.message ?? REASONS[r?.reason ?? ""] ?? r?.reason ?? "Not saved."); return }
    setNote(r.changed ? `Saved ${r.changed} change${r.changed === 1 ? "" : "s"}. The footer, terms and refund page show them now.` : "Nothing changed.")
    if (r.info) setInfo(r.info)
    setReason("")
  }
  if (!info) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Business details on the site</CardTitle>
        <CardDescription>
          Shown in the footer, in the terms and on the <Link href="/refunds" className="underline">refund and delivery page</Link>. Banks check these before
          they approve a merchant account. An empty e-mail or phone isn&apos;t shown.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {FIELDS.map((f) => (
          <label key={f.key} className="block space-y-1">
            <span className="text-xs text-muted-foreground">{f.label}</span>
            <Input value={form[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          </label>
        ))}
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Why the change (kept in the log)</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. support line for the bank application" />
        </label>
        <Button size="sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}
