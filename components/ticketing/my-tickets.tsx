"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import QRCode from "qrcode"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

/* An attendee's own tickets (my_event_tickets, migration 193): the code to show at the gate, what the pass opens, and the waiver. */
export type MyTicket = {
  id: string; ticket_number: string; code: string; status: string; checked_in_at: string | null
  event: { id: string; name: string; starts_at: string | null; location: string | null; zones: Array<{ key: string; label: string }> | null }
  pass: { name: string; kind: string; zones: string[]; dates: string[] | null; reentry: boolean; min_age: number | null }
  waiver: { id: string; title: string; body: string; version: number; minors_need_guardian: boolean; signed: boolean } | null
}

export function TicketCard({ t }: { t: MyTicket }) {
  const router = useRouter()
  const [qr, setQr] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [dob, setDob] = useState("")
  const [guardian, setGuardian] = useState("")
  const [relationship, setRelationship] = useState("")
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { void QRCode.toDataURL(t.code, { width: 220, margin: 1 }).then(setQr) }, [t.code])
  const minor = dob && new Date(dob) > new Date(new Date().setFullYear(new Date().getFullYear() - 18))
  const zoneLabel = (k: string) => k === "all" ? "Every zone" : t.event.zones?.find((z) => z.key === k)?.label ?? k
  const blocked = t.waiver && !t.waiver.signed
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t.event.name}</CardTitle>
        <CardDescription>
          {t.event.starts_at ? new Date(t.event.starts_at).toLocaleString() : ""}{t.event.location ? ` · ${t.event.location}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-[220px_1fr]">
        <div className="text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr && !blocked ? <img src={qr} alt={`Ticket ${t.ticket_number}`} className="mx-auto rounded bg-white p-1" /> : <div className="flex h-[220px] items-center justify-center rounded border text-xs text-muted-foreground">{blocked ? "Sign the waiver to show your code" : "…"}</div>}
          <p className="mt-1 font-mono text-sm">{t.ticket_number}</p>
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <Badge>{t.pass.name}</Badge>
            <Badge variant={t.status === "valid" || t.status === "checked_in" ? "secondary" : "destructive"}>{t.status.replace("_", " ")}</Badge>
          </div>
          <p>Opens: {t.pass.zones.map(zoneLabel).join(", ")}</p>
          {t.pass.dates && <p>Valid on: {t.pass.dates.join(", ")}</p>}
          <p>{t.pass.reentry ? "Re-entry allowed" : "No re-entry once you leave"}{t.pass.min_age ? ` · ID check: ${t.pass.min_age}+` : ""}</p>
          {t.waiver && (t.waiver.signed ? <p className="text-emerald-600">Waiver signed (version {t.waiver.version}).</p> : (
            <div className="space-y-2 rounded border p-2">
              <p className="font-medium">{t.waiver.title} (needed before entry)</p>
              <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs text-muted-foreground">{t.waiver.body}</p>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name (as your signature)" />
              <label className="block text-xs">Your date of birth<Input type="date" value={dob} onChange={(e) => setDob(e.target.value)} /></label>
              {minor && t.waiver.minors_need_guardian && (<>
                <Input value={guardian} onChange={(e) => setGuardian(e.target.value)} placeholder="Parent or guardian's full name" />
                <Input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Relationship (e.g. mother, legal guardian)" />
              </>)}
              <Button size="sm" disabled={!name.trim() || !dob} onClick={async () => {
                const { data, error } = await createClient().rpc("event_waiver_sign", { p_ticket: t.id, p_signer_name: name, p_birthdate: dob, p_guardian_name: guardian || null, p_guardian_relationship: relationship || null })
                const r = data as { ok?: boolean; reason?: string } | null
                setNote(error?.message ?? (r?.ok ? "Signed." : (r?.reason === "guardian_required" ? "Under 18: a parent or guardian must sign with you." : (r?.reason ?? "Not signed").replace(/_/g, " "))))
                if (r?.ok) router.refresh()
              }}>I agree and sign</Button>
              {note && <p className="text-xs">{note}</p>}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
