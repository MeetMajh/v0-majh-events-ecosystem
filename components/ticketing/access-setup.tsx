"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

/*
  Passes and staff for one event (migration 193). Zones and pass rules are rows on events / ticket_types; the waiver and the
  staff roster go through event_waiver_publish and event_staff_set. The gate (event_scan) reads exactly these settings.
*/
export type Zone = { key: string; label: string }
export type PassRow = {
  id: string; name: string; pass_kind: string; credential_role: string; zones: string[]; valid_dates: string[] | null
  reentry: boolean; min_age: number | null; waiver_required: boolean
}
const KINDS = ["general", "day", "weekend", "vip", "competitor", "spectator", "vendor", "press", "staff", "volunteer"]
const ROLES = ["attendee", "competitor", "vendor", "press", "staff", "volunteer"]
const STAFF_ROLES = ["manager", "gate", "volunteer", "security", "medic", "vendor_liaison", "press_liaison"]
const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")

export function ZonesEditor({ eventId, zones }: { eventId: string; zones: Zone[] }) {
  const router = useRouter()
  const [list, setList] = useState<Zone[]>(zones)
  const [label, setLabel] = useState("")
  const [note, setNote] = useState<string | null>(null)
  async function save(next: Zone[]) {
    const { error } = await createClient().from("events").update({ zones: next }).eq("id", eventId)
    setNote(error ? error.message : "Saved.")
    if (!error) { setList(next); router.refresh() }
  }
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Zones</CardTitle><CardDescription>Areas a pass can open: general admission, VIP lounge, competitor hall, vendor floor, backstage.</CardDescription></CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {list.map((z) => (
            <Badge key={z.key} variant="secondary" className="gap-1">{z.label} <span className="text-muted-foreground">({z.key})</span>
              {z.key !== "general" && <button aria-label={`Remove ${z.label}`} onClick={() => save(list.filter((x) => x.key !== z.key))}>×</button>}
            </Badge>
          ))}
        </div>
        <div className="flex gap-2">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="New zone, e.g. Competitor hall" />
          <Button disabled={!slug(label) || list.some((z) => z.key === slug(label))} onClick={() => { void save([...list, { key: slug(label), label: label.trim() }]); setLabel("") }}>Add</Button>
        </div>
        {note && <p className="text-xs">{note}</p>}
      </CardContent>
    </Card>
  )
}

export function PassRules({ pass, zones }: { pass: PassRow; zones: Zone[] }) {
  const router = useRouter()
  const [p, setP] = useState(pass)
  const [dates, setDates] = useState((pass.valid_dates ?? []).join(", "))
  const [note, setNote] = useState<string | null>(null)
  async function save() {
    const list = dates.split(/[,\s]+/).map((d) => d.trim()).filter(Boolean)
    if (list.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) { setNote("Dates as YYYY-MM-DD, separated by commas."); return }
    const { error } = await createClient().from("ticket_types").update({
      pass_kind: p.pass_kind, credential_role: p.credential_role, zones: p.zones.length ? p.zones : ["general"],
      valid_dates: list.length ? list : null, reentry: p.reentry, min_age: p.min_age, waiver_required: p.waiver_required,
    }).eq("id", p.id)
    setNote(error ? error.message : "Saved.")
    if (!error) router.refresh()
  }
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-semibold">{p.name}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs">Kind
          <select className="mt-1 w-full rounded-md border bg-background px-2 py-1" value={p.pass_kind} onChange={(e) => setP({ ...p, pass_kind: e.target.value })}>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label className="text-xs">Badge role
          <select className="mt-1 w-full rounded-md border bg-background px-2 py-1" value={p.credential_role} onChange={(e) => setP({ ...p, credential_role: e.target.value })}>
            {ROLES.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label className="text-xs">Minimum age (blank = none)
          <Input type="number" min={0} max={25} value={p.min_age ?? ""} onChange={(e) => setP({ ...p, min_age: e.target.value ? Number(e.target.value) : null })} />
        </label>
      </div>
      <div className="text-xs">Opens
        <div className="mt-1 flex flex-wrap gap-2">
          {[...zones, { key: "all", label: "Every zone" }].map((z) => (
            <label key={z.key} className="flex items-center gap-1">
              <input type="checkbox" checked={p.zones.includes(z.key)} onChange={(e) => setP({ ...p, zones: e.target.checked ? [...p.zones, z.key] : p.zones.filter((x) => x !== z.key) })} />{z.label}
            </label>
          ))}
        </div>
      </div>
      <label className="block text-xs">Valid on (blank = every day of the event)
        <Input value={dates} onChange={(e) => setDates(e.target.value)} placeholder="2027-03-06, 2027-03-07" />
      </label>
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={p.reentry} onChange={(e) => setP({ ...p, reentry: e.target.checked })} />Re-entry allowed</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={p.waiver_required} onChange={(e) => setP({ ...p, waiver_required: e.target.checked })} />Waiver required</label>
      </div>
      <div className="flex items-center gap-2"><Button size="sm" onClick={save}>Save pass rules</Button>{note && <span className="text-xs">{note}</span>}</div>
    </div>
  )
}

export function WaiverEditor({ eventId, current }: { eventId: string; current: { version: number; title: string; body: string; minors_need_guardian: boolean } | null }) {
  const router = useRouter()
  const [title, setTitle] = useState(current?.title ?? "Event waiver")
  const [body, setBody] = useState(current?.body ?? "")
  const [guardian, setGuardian] = useState(current?.minors_need_guardian ?? true)
  const [note, setNote] = useState<string | null>(null)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Waiver {current ? `(version ${current.version})` : "(none yet)"}</CardTitle>
        <CardDescription>Passes marked &quot;Waiver required&quot; can&apos;t get in until their holder signs the latest version on My tickets. Publishing a change makes a new version everyone signs again. Have your lawyer check the wording.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Waiver title" />
        <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="The waiver text attendees agree to" aria-label="Waiver text" />
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={guardian} onChange={(e) => setGuardian(e.target.checked)} />Under-18s need a parent or guardian to sign with them</label>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={!body.trim()} onClick={async () => {
            const { data, error } = await createClient().rpc("event_waiver_publish", { p_event: eventId, p_title: title, p_body: body, p_minors_need_guardian: guardian })
            const r = data as { ok?: boolean; reason?: string; version?: number } | null
            setNote(error?.message ?? (r?.ok ? `Published version ${r.version}.` : (r?.reason ?? "Not published").replace(/_/g, " ")))
            if (r?.ok) router.refresh()
          }}>{current ? "Publish new version" : "Publish waiver"}</Button>
          {note && <span className="text-xs">{note}</span>}
        </div>
      </CardContent>
    </Card>
  )
}

export function StaffRoster({ eventId, staff }: { eventId: string; staff: Array<{ user_id: string; role: string; name: string; username: string | null }> }) {
  const router = useRouter()
  const [person, setPerson] = useState("")
  const [role, setRole] = useState("gate")
  const [note, setNote] = useState<string | null>(null)
  async function set(who: string, r: string | null) {
    const { data, error } = await createClient().rpc("event_staff_set", { p_event: eventId, p_person: who, p_role: r })
    const res = data as { ok?: boolean; reason?: string } | null
    setNote(error?.message ?? (res?.ok ? "Saved." : (res?.reason ?? "Not saved").replace(/_/g, " ")))
    if (res?.ok) { setPerson(""); router.refresh() }
  }
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Event staff</CardTitle><CardDescription>Gate, volunteers and security can scan; managers can also change these settings. Your business&apos;s members can always scan.</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {staff.length === 0 && <p className="text-muted-foreground">No event staff yet.</p>}
        {staff.map((s) => (
          <div key={s.user_id} className="flex items-center justify-between border-t pt-2">
            <span>{s.name}{s.username ? ` (@${s.username})` : ""} · {s.role.replace("_", " ")}</span>
            {s.username && <Button size="sm" variant="ghost" onClick={() => set(s.username!, null)}>Remove</Button>}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Input className="min-w-[180px] flex-1" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Username or email" />
          <select className="rounded-md border bg-background px-2" value={role} onChange={(e) => setRole(e.target.value)}>{STAFF_ROLES.map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}</select>
          <Button disabled={!person.trim()} onClick={() => set(person, role)}>Add</Button>
        </div>
        {note && <p className="text-xs">{note}</p>}
      </CardContent>
    </Card>
  )
}
