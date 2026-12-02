"use client"

import { useEffect, useRef, useState } from "react"
import {
  Send,
  Bot,
  User,
  Loader2,
  Database,
  ShieldAlert,
  ShieldCheck,
  EyeOff,
  AlertTriangle,
  CircleDashed,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import ReactMarkdown from "react-markdown"
import Link from "next/link"

/*
  Ralph's front end.

  The route at /api/run was rewritten to return a GROUNDED answer: a plain
  string in `result`, plus a `grounding` block saying whether the gate allowed
  the draft through, which claims it checked, what evidence it was permitted
  to cite, and — on a refusal — the draft that was withheld.

  This component was written against the shape the route had BEFORE that
  rewrite, and it was never updated. Four consequences, all of them live
  until now:

    1. It read `data.result.content[0].text`. On a string that is undefined,
       so it fell through to `data.result.text`, also undefined, and landed on
       `JSON.stringify(data.result)`. A successful answer would have rendered
       wrapped in literal quote marks with its newlines as backslash-n. Its
       own comment admitted the shape it expected: "In the legacy route".
    2. It dropped `conversationId` in both directions. The route hands one
       back and accepts one; sending neither meant every turn opened a new
       thread, so nothing was ever a conversation.
    3. It discarded the whole `grounding` block. That block is the only thing
       separating this from an ordinary chat box, and none of it reached the
       screen.
    4. The header asserted "Live Schema Active" and "Live RLS Active" as
       static text, before anything had been read and whether or not the read
       succeeded. A badge that is green unconditionally is decoration, not
       status — and this estate has been burned by exactly that: a check that
       always passes is indistinguishable from no check.

  It was also never imported by anything, which is why
  public.guide_conversations and public.guide_messages sat at zero rows. The
  route persists every turn, including the ones the gate refuses, so zero
  rows meant zero turns — not zero successes.
*/

/** The `grounding` block as /api/run returns it. */
type Grounding = {
  allowed: boolean
  reason?: string
  claims?: string[]
  evidence?: string[]
  identityReplaced?: string[]
  withheld?: string
  unspecifiedTools?: string[]
}

/** A proposal as /api/run returns it — taken from the tool result, not the model's text. */
type Proposal = {
  id: string
  intent_type: string
  tenant_id: string
  status: string
  payload: Record<string, unknown>
  rationale: string | null
  problems: string[]
}

type Message = {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  grounding?: Grounding
  transcript?: { saved: boolean; reason?: string }
  proposals?: Proposal[]
  tools?: { tool: string; ok: boolean }[]
}

/*
  An approval card. What Ralph proposed, read from the queue's own answer,
  with the decision one click away. The database still decides: a person
  without the capability gets the refusal it returns, shown as-is.
*/
function ProposalCard({ p }: { p: Proposal }) {
  const [status, setStatus] = useState(p.status)
  const [outcome, setOutcome] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function decide(approve: boolean) {
    setBusy(true)
    setOutcome(null)
    try {
      const res = await fetch(`/api/intents/${p.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setOutcome(data?.error ?? `Request failed (${res.status})`)
        return
      }
      setStatus(data?.intent?.status ?? status)
      setOutcome(data?.outcome ?? null)
    } finally {
      setBusy(false)
    }
  }

  const fields = Object.entries(p.payload ?? {})
  return (
    <div className="not-prose mt-3 rounded-md border border-border bg-background p-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-mono font-medium text-foreground">{p.intent_type}</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">{status}</span>
        <Link href="/dashboard/admin/inbox" className="ml-auto text-xs text-primary hover:underline">
          Open inbox
        </Link>
      </div>
      {fields.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {fields.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k.replace(/_/g, " ")}</dt>
              <dd className="text-foreground">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {p.problems.length > 0 && <p className="mt-2 text-xs text-destructive">{p.problems.join("; ")}</p>}
      {status === "proposed" && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy} onClick={() => decide(true)}>
            Approve
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(false)}>
            Reject
          </Button>
        </div>
      )}
      {outcome && <p className="mt-2 text-xs text-muted-foreground">{outcome}</p>}
    </div>
  )
}

let seq = 0
const nextId = (p: string) => `${p}${Date.now()}_${seq++}`

/*
  What the gate decided, shown rather than summarised away.

  A refusal is not an error and is not styled as one: the gate replacing an
  unsupportable draft is the feature working. What would be a failure is the
  user never learning it happened.
*/
function GroundingPanel({ g }: { g: Grounding }) {
  const [showWithheld, setShowWithheld] = useState(false)

  return (
    <div className="mt-3 pt-3 border-t border-border/60 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {g.allowed ? (
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
            <ShieldCheck className="h-3.5 w-3.5" />
            Grounded
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
            <ShieldAlert className="h-3.5 w-3.5" />
            Gate replaced the answer
          </span>
        )}

        {typeof g.evidence?.length === "number" && g.allowed && (
          <span className="text-muted-foreground">
            {g.evidence.length} piece{g.evidence.length === 1 ? "" : "s"} of evidence cited
          </span>
        )}

        {g.claims?.length ? (
          <span className="text-muted-foreground">
            {g.claims.length} claim{g.claims.length === 1 ? "" : "s"} checked
          </span>
        ) : null}
      </div>

      {!g.allowed && g.reason && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Why: </span>
          {g.reason}
        </p>
      )}

      {g.identityReplaced?.length ? (
        <p className="inline-flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
          <span>
            Identity guard fired: {g.identityReplaced.join("; ")}
          </span>
        </p>
      ) : null}

      {g.unspecifiedTools?.length ? (
        <p className="text-muted-foreground">
          Tools mounted but not described in the manifest:{" "}
          {g.unspecifiedTools.join(", ")}
        </p>
      ) : null}

      {g.claims?.length ? (
        <details className="group">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground select-none">
            What was checked
          </summary>
          <ul className="mt-1.5 ml-4 list-disc space-y-0.5 text-muted-foreground">
            {g.claims.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {g.allowed && g.evidence?.length ? (
        <details>
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground select-none">
            Evidence it was allowed to cite
          </summary>
          <ul className="mt-1.5 ml-4 list-disc space-y-0.5 text-muted-foreground break-all">
            {g.evidence.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {/*
        The withheld draft. The route returns it on a refusal precisely
        because it is unrecoverable once discarded, and it is the first thing
        an audit of a grounded assistant goes looking for. It is kept behind a
        click so it cannot be mistaken for the answer.
      */}
      {!g.allowed && g.withheld ? (
        <div>
          <button
            type="button"
            onClick={() => setShowWithheld((v) => !v)}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <EyeOff className="h-3.5 w-3.5" />
            {showWithheld ? "Hide" : "Show"} the draft that was withheld
          </button>
          {showWithheld && (
            <pre className="mt-2 p-3 rounded bg-background border border-dashed border-amber-500/40 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">
              {g.withheld}
            </pre>
          )}
        </div>
      ) : null}
    </div>
  )
}

export default function AIAssistantClient() {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  /*
    The thread. The route opens one on the first turn and returns its id;
    from then on every turn carries it, so the transcript in
    guide_conversations is one conversation instead of N conversations of one
    message each.
  */
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [last, setLast] = useState<Grounding | null>(null)
  const [transcriptNote, setTranscriptNote] = useState<string | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  async function send(task: string) {
    setMessages((prev) => [...prev, { id: nextId("u"), role: "user", content: task }])
    setInput("")
    setIsLoading(true)
    setTranscriptNote(null)

    try {
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(conversationId ? { task, conversationId } : { task }),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        /*
          The route's failures are JSON and specific — 401 unauthorised, 503
          no API key, 500 prompt audit, 502 upstream — so they are reported
          specifically. The previous version threw `await res.text()` into
          the thread, turning a diagnosable 503 into a wall of braces.
        */
        const detail = data?.claimedButNotWired?.length
          ? `Prompt audit failed. The system prompt claims tools this deployment does not have: ${data.claimedButNotWired.join(
              ", "
            )}. That is a bug in the manifest, not in your question.`
          : data?.detail
            ? `${data.error ?? "Request failed"} (${res.status}) — ${data.detail}`
            : `${data?.error ?? res.statusText} (${res.status})`

        setMessages((prev) => [...prev, { id: nextId("e"), role: "system", content: detail }])
        return
      }

      // `result` is a string, and has been since the route was rewritten.
      const answer = typeof data?.result === "string" ? data.result : ""
      if (typeof data?.conversationId === "string") setConversationId(data.conversationId)

      const grounding: Grounding | undefined = data?.grounding
      setLast(grounding ?? null)

      /*
        A transcript that failed to save is said out loud. persistTurn
        deliberately never throws, so the answer arrives either way — which
        means a silent failure here would leave the thread looking recorded
        when it is not.
      */
      if (data?.transcript && data.transcript.saved === false) {
        setTranscriptNote(data.transcript.reason ?? "unknown reason")
      }

      setMessages((prev) => [
        ...prev,
        {
          id: nextId("a"),
          role: "assistant",
          content: answer || "_The route returned no text for this turn._",
          grounding,
          transcript: data?.transcript,
          proposals: Array.isArray(data?.proposals) ? data.proposals : undefined,
          tools: Array.isArray(data?.tools) ? data.tools : undefined,
        },
      ])
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("e"),
          role: "system",
          content: err?.message ? `Network error — ${err.message}` : "Network error",
        },
      ])
    } finally {
      setIsLoading(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const task = input.trim()
    if (!task || isLoading) return
    void send(task)
  }

  return (
    <div className="flex flex-col h-[700px] border border-border rounded-md bg-card">
      <div className="flex items-center justify-between p-4 border-b bg-muted/20 gap-4">
        <div className="flex items-center gap-2 text-primary font-medium flex-shrink-0">
          <Bot className="h-5 w-5" />
          MAJH Architect
        </div>

        {/*
          Status of the LAST TURN, not a decoration. Before anything has been
          asked there is nothing to report, and it says so.
        */}
        <div className="flex items-center gap-4 text-xs min-w-0">
          {last === null ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CircleDashed className="h-3 w-3" />
              Nothing read yet
            </span>
          ) : last.allowed ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <Database className="h-3 w-3" />
              Last answer grounded in live schema &amp; RLS
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 truncate">
              <ShieldAlert className="h-3 w-3 flex-shrink-0" />
              <span className="truncate">Last answer replaced by the gate</span>
            </span>
          )}
        </div>
      </div>

      {transcriptNote && (
        <div className="px-4 py-2 border-b bg-amber-500/10 text-xs text-amber-700 dark:text-amber-400">
          This turn was answered but <strong>not recorded</strong>: {transcriptNote}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center opacity-60 px-6">
            <Bot className="h-16 w-16 mb-4" />
            <h3 className="text-lg font-medium">Ask about the database as it is right now</h3>
            <p className="text-sm max-w-md mt-2">
              Each turn reads the live schema and RLS policies, and the answer is checked
              against what was actually read before you see it. It cannot read the codebase,
              documentation, commit history or tenant rows — it will say so rather than guess.
            </p>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {m.role !== "user" && (
              <div
                className={`h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                  m.role === "system" ? "bg-destructive/10" : "bg-primary/10"
                }`}
              >
                {m.role === "system" ? (
                  <AlertTriangle className="h-4 w-4 text-destructive" />
                ) : (
                  <Bot className="h-4 w-4 text-primary" />
                )}
              </div>
            )}

            <div
              className={`px-4 py-3 rounded-lg max-w-[85%] overflow-x-auto ${
                m.role === "user"
                  ? "bg-primary text-primary-foreground ml-auto"
                  : m.role === "system"
                    ? "bg-destructive/5 border border-destructive/30 text-sm"
                    : "bg-muted border border-border prose prose-sm dark:prose-invert max-w-none"
              }`}
            >
              {m.role === "user" ? (
                <div className="whitespace-pre-wrap text-sm">{m.content}</div>
              ) : m.role === "system" ? (
                <div className="whitespace-pre-wrap">{m.content}</div>
              ) : (
                <>
                  <ReactMarkdown>{m.content}</ReactMarkdown>
                  {m.proposals?.map((p) => <ProposalCard key={p.id} p={p} />)}
                  {m.tools && m.tools.length > 0 && (
                    <p className="not-prose mt-2 text-[11px] text-muted-foreground">
                      Tools: {m.tools.map((t) => `${t.tool}${t.ok ? "" : " (failed)"}`).join(", ")}
                    </p>
                  )}
                  {m.grounding && <GroundingPanel g={m.grounding} />}
                </>
              )}
            </div>

            {m.role === "user" && (
              <div className="h-8 w-8 rounded-full bg-secondary flex items-center justify-center flex-shrink-0">
                <User className="h-4 w-4 text-secondary-foreground" />
              </div>
            )}
          </div>
        ))}

        {isLoading && (
          <div className="flex gap-3 justify-start">
            <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Loader2 className="h-4 w-4 text-primary animate-spin" />
            </div>
            <div className="px-4 py-3 rounded-lg bg-muted border border-border text-sm text-muted-foreground flex items-center">
              Working: reading what the question needs, then checking the answer against it…
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="p-4 border-t bg-muted/10">
        <form onSubmit={handleSubmit} className="flex gap-2 relative">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a table, a policy, or whether something is actually scoped…"
            className="min-h-[60px] max-h-[200px] flex-1 resize-y bg-background"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                const task = input.trim()
                if (task && !isLoading) void send(task)
              }
            }}
          />
          <Button type="submit" disabled={isLoading || !input.trim()} className="self-end">
            <Send className="h-4 w-4" />
          </Button>
        </form>
        {conversationId && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            Recorded as one thread — every turn, including any the gate refuses.
          </p>
        )}
      </div>
    </div>
  )
}
