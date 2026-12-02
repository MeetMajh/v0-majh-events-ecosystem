"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { updateContactStatus } from "@/lib/content-actions"
import { Bot, Check, Inbox, Loader2, Mail, User, X } from "lucide-react"

export type InboxTenant = {
  tenant_id: string
  name: string
  slug: string
  role: string | null
  capabilities: string[] | null
}

export type IntentTypeInfo = { key: string; title: string; required_cap: string; risk: string }

export type InboxIntent = {
  id: string
  tenant_id: string
  tenant_name?: string | null
  intent_type: string
  status: "proposed" | "committed" | "rejected" | "failed" | "cancelled"
  payload: Record<string, unknown>
  actor_id: string
  actor_kind: string
  agent_name: string | null
  channel: string
  rationale: string | null
  problems: string[]
  subject_type: string | null
  subject_id: string | null
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
  error: string | null
  created_at: string
}

type Enquiry = {
  id: string
  name: string
  email: string
  phone: string | null
  subject: string | null
  type: string
  message: string
  status: string
  created_at: string
}

type Selection = { kind: "intent"; id: string } | { kind: "enquiry"; id: string } | null

const STATUS_STYLE: Record<string, string> = {
  proposed: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  committed: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  rejected: "bg-muted text-muted-foreground",
  failed: "bg-destructive/15 text-destructive border-destructive/30",
  cancelled: "bg-muted text-muted-foreground",
}

const humanize = (key: string) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "")

function PayloadView({ payload }: { payload: Record<string, unknown> }) {
  const entries = Object.entries(payload ?? {})
  if (!entries.length) return <p className="text-sm text-muted-foreground">No fields.</p>
  return (
    <dl className="grid grid-cols-[minmax(120px,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{humanize(k)}</dt>
          <dd className="font-medium text-foreground break-words">
            {typeof v === "object" ? JSON.stringify(v) : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export default function InboxClient({
  userId,
  tenants,
  intentTypes,
  intents,
  enquiries,
}: {
  userId: string
  tenants: InboxTenant[]
  intentTypes: IntentTypeInfo[]
  intents: InboxIntent[]
  enquiries: Enquiry[]
}) {
  const router = useRouter()
  const pending = intents.filter((i) => i.status === "proposed")
  const decided = intents.filter((i) => i.status !== "proposed")
  const [tab, setTab] = useState<"pending" | "decided" | "enquiries">("pending")
  const [selected, setSelected] = useState<Selection>(
    pending[0] ? { kind: "intent", id: pending[0].id } : enquiries[0] ? { kind: "enquiry", id: enquiries[0].id } : null,
  )
  const [note, setNote] = useState("")
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const [busy, startTransition] = useTransition()

  const typeInfo = useMemo(() => new Map(intentTypes.map((t) => [t.key, t])), [intentTypes])
  const capsByTenant = useMemo(
    () => new Map(tenants.map((t) => [t.tenant_id, new Set(t.capabilities ?? [])])),
    [tenants],
  )

  const intent = selected?.kind === "intent" ? intents.find((i) => i.id === selected.id) ?? null : null
  const enquiry = selected?.kind === "enquiry" ? enquiries.find((e) => e.id === selected.id) ?? null : null

  /*
    Whether to OFFER the buttons. Display only: the database decides, and
    refuses a decision from anyone without the type's capability (084), and
    a four-eyes approval by the proposer.
  */
  function decidability(i: InboxIntent): { can: boolean; why?: string } {
    if (i.status !== "proposed") return { can: false, why: `Already ${i.status}.` }
    const info = typeInfo.get(i.intent_type)
    const caps = capsByTenant.get(i.tenant_id)
    if (!info || !caps?.has(info.required_cap)) {
      return { can: false, why: `Deciding needs ${info?.required_cap ?? "a capability"} in this tenant, which you do not hold.` }
    }
    if (info.risk === "four_eyes" && i.actor_id === userId) {
      return { can: false, why: "Four-eyes: you proposed this, so someone else must approve it." }
    }
    return { can: true }
  }

  function decide(i: InboxIntent, approve: boolean) {
    setMessage(null)
    startTransition(async () => {
      const res = await fetch(`/api/intents/${i.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve, note: note.trim() || undefined }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setMessage({ tone: "error", text: data?.error ?? `Request failed (${res.status})` })
        return
      }
      setMessage({
        tone: data?.intent?.status === "committed" || !approve ? "ok" : "error",
        text: data?.outcome ?? "Decided.",
      })
      setNote("")
      router.refresh()
    })
  }

  function setEnquiryStatus(e: Enquiry, status: string) {
    setMessage(null)
    startTransition(async () => {
      const result = await updateContactStatus(e.id, status)
      if (result && "error" in result && result.error) setMessage({ tone: "error", text: result.error })
      else {
        setMessage({ tone: "ok", text: `Marked ${status}.` })
        router.refresh()
      }
    })
  }

  const list =
    tab === "pending" ? pending : tab === "decided" ? decided : null

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(320px,1.4fr)_minmax(240px,0.9fr)]">
      {/* Left: the queue */}
      <section className="rounded-lg border border-border bg-card">
        <div className="flex border-b border-border text-sm">
          {(
            [
              ["pending", `Waiting (${pending.length})`],
              ["decided", `Decided (${decided.length})`],
              ["enquiries", `Enquiries (${enquiries.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex-1 px-3 py-2 font-medium transition-colors ${
                tab === key ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <ul className="max-h-[640px] divide-y divide-border overflow-y-auto">
          {list?.map((i) => (
            <li key={i.id}>
              <button
                onClick={() => {
                  setSelected({ kind: "intent", id: i.id })
                  setMessage(null)
                }}
                className={`w-full px-3 py-3 text-left transition-colors hover:bg-muted/40 ${
                  intent?.id === i.id ? "bg-muted/60" : ""
                }`}
              >
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {i.actor_kind === "agent" ? <Bot className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
                  <span>{i.actor_kind === "agent" ? `${i.agent_name ?? "Agent"} proposed` : "Proposed by a person"}</span>
                  <span className="ml-auto">{when(i.created_at)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="font-mono text-sm text-foreground">{i.intent_type}</span>
                  <Badge variant="outline" className={STATUS_STYLE[i.status]}>
                    {i.status}
                  </Badge>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">{i.tenant_name ?? i.tenant_id}</div>
              </button>
            </li>
          ))}

          {tab === "enquiries" &&
            enquiries.map((e) => (
              <li key={e.id}>
                <button
                  onClick={() => {
                    setSelected({ kind: "enquiry", id: e.id })
                    setMessage(null)
                  }}
                  className={`w-full px-3 py-3 text-left transition-colors hover:bg-muted/40 ${
                    enquiry?.id === e.id ? "bg-muted/60" : ""
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Mail className="h-3.5 w-3.5" />
                    <span>{humanize(e.type)}</span>
                    <span className="ml-auto">{when(e.created_at)}</span>
                  </div>
                  <div className="mt-1 text-sm font-medium text-foreground">{e.subject || "(no subject)"}</div>
                  <div className="text-xs text-muted-foreground">
                    {e.name} · {e.status}
                  </div>
                </button>
              </li>
            ))}

          {((list && list.length === 0) || (tab === "enquiries" && enquiries.length === 0)) && (
            <li className="flex flex-col items-center gap-2 px-3 py-10 text-center text-sm text-muted-foreground">
              <Inbox className="h-6 w-6" />
              {tab === "pending"
                ? "Nothing is waiting for a decision."
                : tab === "decided"
                  ? "Nothing has been decided yet."
                  : "No enquiries you can see. Spam is hidden."}
            </li>
          )}
        </ul>
      </section>

      {/* Middle: details */}
      <section className="rounded-lg border border-border bg-card p-5">
        {intent && (
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-mono text-lg font-semibold text-foreground">{intent.intent_type}</h2>
                <Badge variant="outline" className={STATUS_STYLE[intent.status]}>
                  {intent.status}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {typeInfo.get(intent.intent_type)?.title ?? ""} · {intent.tenant_name ?? intent.tenant_id} · via{" "}
                {intent.channel}
              </p>
            </div>

            {intent.rationale && (
              <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
                <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {intent.actor_kind === "agent" ? `Why ${intent.agent_name ?? "the agent"} proposed this` : "Note"}
                </div>
                {intent.rationale}
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">What it will do</div>
              <PayloadView payload={intent.payload} />
            </div>

            {intent.problems?.length > 0 && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {intent.problems.join("; ")}
              </div>
            )}

            {intent.status !== "proposed" && (
              <div className="space-y-1 text-sm text-muted-foreground">
                {intent.decided_at && <div>Decided {when(intent.decided_at)}{intent.decision_note ? ` — ${intent.decision_note}` : ""}</div>}
                {intent.subject_type && <div>Produced {intent.subject_type} <span className="font-mono">{intent.subject_id}</span></div>}
                {intent.error && <div className="text-destructive">{intent.error}</div>}
              </div>
            )}
          </div>
        )}

        {enquiry && (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-foreground">{enquiry.subject || "(no subject)"}</h2>
              <p className="text-sm text-muted-foreground">
                {enquiry.name} · {enquiry.email}
                {enquiry.phone ? ` · ${enquiry.phone}` : ""} · {humanize(enquiry.type)}
              </p>
            </div>
            <p className="whitespace-pre-wrap text-sm text-foreground">{enquiry.message}</p>
          </div>
        )}

        {!intent && !enquiry && <p className="text-sm text-muted-foreground">Select something on the left.</p>}
      </section>

      {/* Right: actions */}
      <section className="space-y-3 rounded-lg border border-border bg-card p-5">
        {intent &&
          (() => {
            const d = decidability(intent)
            return (
              <>
                <h3 className="text-sm font-semibold text-foreground">Decision</h3>
                {d.can ? (
                  <>
                    <Textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Optional note, kept with the decision"
                      rows={3}
                    />
                    <Button
                      className="w-full bg-emerald-600 text-white hover:bg-emerald-700"
                      disabled={busy}
                      onClick={() => decide(intent, true)}
                    >
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
                      Approve
                    </Button>
                    <Button variant="destructive" className="w-full" disabled={busy} onClick={() => decide(intent, false)}>
                      <X className="mr-1.5 h-4 w-4" />
                      Reject
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Approving re-checks the request first. If it no longer holds, it fails instead of changing
                      anything.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{d.why}</p>
                )}
              </>
            )
          })()}

        {enquiry && (
          <>
            <h3 className="text-sm font-semibold text-foreground">Enquiry</h3>
            {(["read", "responded", "spam"] as const).map((s) => (
              <Button
                key={s}
                variant={s === "spam" ? "outline" : "secondary"}
                className="w-full"
                disabled={busy || enquiry.status === s}
                onClick={() => setEnquiryStatus(enquiry, s)}
              >
                Mark {s}
              </Button>
            ))}
          </>
        )}

        {message && (
          <p className={`text-sm ${message.tone === "ok" ? "text-emerald-600" : "text-destructive"}`}>{message.text}</p>
        )}
      </section>
    </div>
  )
}
