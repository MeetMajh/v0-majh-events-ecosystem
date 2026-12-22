"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

/* Platform admins change Guardian rows (migration 192): every change needs a reason and is logged in core.guardian_skill_log. */

async function call(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await createClient().rpc(fn, args)
  const r = data as { ok?: boolean; reason?: string } | null
  if (error) return error.message
  if (!r?.ok) return (r?.reason ?? "not saved").replace(/_/g, " ")
  return null
}

export function SkillEditor({ skill }: { skill: { key: string; enabled: boolean; in_menu: boolean; triggers: unknown } }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [triggers, setTriggers] = useState(JSON.stringify(skill.triggers, null, 1))
  const [reason, setReason] = useState("")
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save(values: Record<string, unknown>) {
    setBusy(true)
    setNote(null)
    const err = await call("guardian_skill_set", { p_key: skill.key, p_values: values, p_reason: reason })
    setNote(err ?? "Saved.")
    if (!err) { setReason(""); router.refresh() }
    setBusy(false)
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>{open ? "Close" : "Edit"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded border p-2">
          <Textarea value={triggers} onChange={(e) => setTriggers(e.target.value)} rows={6} className="font-mono text-xs" aria-label="Triggers" />
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (kept in the change log)" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !reason.trim()} onClick={() => {
              let parsed: unknown
              try { parsed = JSON.parse(triggers) } catch { setNote("The triggers aren't valid JSON."); return }
              void save({ triggers: parsed })
            }}>Save triggers</Button>
            <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => save({ enabled: !skill.enabled })}>{skill.enabled ? "Switch off" : "Switch on"}</Button>
            <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => save({ in_menu: !skill.in_menu })}>{skill.in_menu ? "Hide from menu" : "Show in menu"}</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Kinds: command (/word), exact, regex, all (every word), any (one word). Scores add up; 80+ acts, 20 to 80 asks &quot;did you mean&quot;.</p>
          {note && <p className="text-xs">{note}</p>}
        </div>
      )}
    </div>
  )
}

export function SynonymForm() {
  const router = useRouter()
  const [term, setTerm] = useState("")
  const [canonical, setCanonical] = useState("")
  const [reason, setReason] = useState("")
  const [note, setNote] = useState<string | null>(null)
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input className="w-32" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="word people use" aria-label="Word" />
      <Input className="w-32" value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder="means (blank = remove)" aria-label="Means" />
      <Input className="w-48" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" aria-label="Why" />
      <Button size="sm" disabled={!term.trim() || !reason.trim()} onClick={async () => {
        const err = await call("guardian_synonym_set", { p_term: term, p_canonical: canonical, p_reason: reason })
        setNote(err ?? "Saved.")
        if (!err) { setTerm(""); setCanonical(""); setReason(""); router.refresh() }
      }}>Save</Button>
      {note && <span className="text-xs">{note}</span>}
    </div>
  )
}

export function CorpusForm({ skills, utterance: initial }: { skills: string[]; utterance?: string }) {
  const router = useRouter()
  const [utterance, setUtterance] = useState(initial ?? "")
  const [expect, setExpect] = useState("")
  const [note, setNote] = useState<string | null>(null)
  return (
    <div className="flex flex-wrap items-end gap-2">
      {!initial && <Input className="min-w-[200px] flex-1" value={utterance} onChange={(e) => setUtterance(e.target.value)} placeholder="What someone typed" aria-label="Sentence" />}
      <select className="rounded-md border bg-background px-2 py-1 text-sm" value={expect} onChange={(e) => setExpect(e.target.value)} aria-label="Should go to">
        <option value="">Should go to…</option>
        <option value="help">help (search the FAQ)</option>
        {skills.map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
      <Button size="sm" variant="outline" disabled={!utterance.trim() || !expect} onClick={async () => {
        const err = await call("guardian_corpus_set", { p_utterance: utterance, p_expect: expect })
        setNote(err ?? "Added to the test sentences.")
        if (!err) { if (!initial) setUtterance(""); router.refresh() }
      }}>Add test</Button>
      {note && <span className="text-xs">{note}</span>}
    </div>
  )
}

export function CorpusRemove({ utterance }: { utterance: string }) {
  const router = useRouter()
  return (
    <button className="text-xs underline" onClick={async () => { const err = await call("guardian_corpus_set", { p_utterance: utterance, p_expect: "" }); if (!err) router.refresh() }}>
      remove
    </button>
  )
}
