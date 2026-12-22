"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"

/*
  One support case (migration 192), for its member or for staff. Replies and actions go through
  guardian_case_reply / guardian_case_act; staff may add internal notes the member never sees.
*/
export type CaseMessage = { kind: "member" | "staff" | "system"; body: string; at: string; internal?: boolean }
export type CaseRow = {
  id: string; reference: string; guardian: string; subject: string; status: string; level: string | null
  created_at: string; updated_at: string; messages: CaseMessage[]
  member?: string; tournament?: string | null; claimed_by?: string | null; claimed_by_name?: string | null; tier?: number; is_minor?: boolean
}

const STATUS: Record<string, string> = { open: "Open", in_progress: "Being handled", waiting_on_member: "Waiting on you", resolved: "Resolved" }
const STAFF_STATUS: Record<string, string> = { open: "Open", in_progress: "In progress", waiting_on_member: "Waiting on member", resolved: "Resolved" }

export function CaseThread({ c, staff, highlight }: { c: CaseRow; staff: boolean; highlight?: boolean }) {
  const router = useRouter()
  const [body, setBody] = useState("")
  const [internal, setInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function reply() {
    setBusy(true)
    setNote(null)
    const { data, error } = await createClient().rpc("guardian_case_reply", { p_case: c.id, p_body: body, p_internal: staff && internal })
    const r = data as { ok?: boolean; reason?: string } | null
    if (error || !r?.ok) setNote(error?.message ?? r?.reason ?? "Not sent.")
    else { setBody(""); router.refresh() }
    setBusy(false)
  }
  async function act(action: string) {
    setBusy(true)
    setNote(null)
    const { data, error } = await createClient().rpc("guardian_case_act", { p_case: c.id, p_action: action })
    const r = data as { ok?: boolean; reason?: string } | null
    if (error || !r?.ok) setNote(error?.message ?? (r?.reason === "top_of_ladder" ? "This is already at the top level." : r?.reason ?? "Not done."))
    else router.refresh()
    setBusy(false)
  }

  return (
    <div id={`case-${c.id}`} className={`space-y-3 rounded-lg border p-4 ${highlight ? "ring-2 ring-primary" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="font-semibold">{c.reference}: {c.subject}</p>
          <p className="text-xs text-muted-foreground">
            {staff && c.member ? `${c.member} · ` : ""}{c.tournament ? `${c.tournament} · ` : ""}with the {c.guardian} · level: {c.level ?? "?"} · opened {new Date(c.created_at).toLocaleString()}
            {staff && c.claimed_by_name ? ` · handled by ${c.claimed_by_name}` : ""}
          </p>
        </div>
        <Badge variant={c.status === "resolved" ? "secondary" : "default"}>{(staff ? STAFF_STATUS : STATUS)[c.status] ?? c.status}</Badge>
      </div>
      <div className="space-y-2">
        {c.messages.map((m, i) => (
          <div key={i} className={`rounded-md p-2 text-sm ${m.kind === "staff" ? "bg-primary/10" : m.kind === "system" ? "bg-muted text-muted-foreground" : "bg-muted/50"} ${m.internal ? "border border-dashed border-amber-500" : ""}`}>
            <p className="text-xs font-medium">{m.kind === "staff" ? "MAJH team" : m.kind === "system" ? "Note" : staff ? "Member" : "You"}{m.internal ? " (internal, member can't see)" : ""} · {new Date(m.at).toLocaleString()}</p>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </div>
        ))}
      </div>
      <div className="space-y-2">
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={3}
          placeholder={staff ? "Reply to the member, or add an internal note" : c.status === "resolved" ? "Reply to reopen this case" : "Add a reply"} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy || !body.trim()} onClick={reply}>{staff && internal ? "Add internal note" : "Send reply"}</Button>
          {staff && (
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
            </label>
          )}
          {staff && c.status !== "resolved" && !c.claimed_by && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("claim")}>Take this case</Button>}
          {staff && c.status !== "resolved" && c.claimed_by && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("release")}>Hand back</Button>}
          {staff && c.status !== "resolved" && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("escalate")}>Escalate</Button>}
          {c.status !== "resolved" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("resolve")}>{staff ? "Mark resolved" : "Close case"}</Button>}
          {staff && c.status === "resolved" && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("reopen")}>Reopen</Button>}
        </div>
        {note && <p className="text-sm text-destructive">{note}</p>}
      </div>
    </div>
  )
}
