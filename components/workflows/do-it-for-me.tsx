"use client"

// "Do it for me": starts a deterministic workflow run (core.workflow_steps rows) and shows every step live.
// The database does the work; this panel only presses start, answers questions and shows the feed.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, CircleDashed, Clock, HelpCircle, Loader2, Minus, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { ACTIVE, WORKFLOW_REASONS, type WorkflowEvent, type WorkflowResult, type WorkflowRun } from "@/lib/workflows"

type StepState = "pending" | "current" | WorkflowEvent["status"]

function StepIcon({ state }: { state: StepState }) {
  if (state === "done" || state === "succeeded") return <Check className="h-4 w-4 text-emerald-500" />
  if (state === "skipped") return <Minus className="h-4 w-4 text-muted-foreground" />
  if (state === "asked") return <HelpCircle className="h-4 w-4 text-amber-500" />
  if (state === "waiting") return <Clock className="h-4 w-4 text-sky-500" />
  if (state === "failed" || state === "cancelled") return <X className="h-4 w-4 text-destructive" />
  if (state === "current") return <Loader2 className="h-4 w-4 animate-spin text-primary" />
  return <CircleDashed className="h-4 w-4 text-muted-foreground/50" />
}

export function DoItForMe({
  workflow,
  subjectId,
  title = "Do it for me",
  description,
  buttonLabel = "Do it for me",
}: {
  workflow: string
  subjectId: string
  title?: string
  description?: string
  buttonLabel?: string
}) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [run, setRun] = useState<WorkflowRun | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answer, setAnswer] = useState("")
  const lastStatus = useRef<string | null>(null)

  const take = useCallback((res: WorkflowResult | null) => {
    if (!res) return
    if (!res.ok && !res.run) { setError(WORKFLOW_REASONS[res.reason ?? ""] ?? "That didn't work."); return }
    setError(null)
    setRun(res.run ?? null)
  }, [])

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("my_workflow_run", { p_workflow: workflow, p_subject: subjectId })
    take(data as WorkflowResult)
    setLoaded(true)
  }, [supabase, workflow, subjectId, take])

  useEffect(() => { void load() }, [load])

  // Live: the sweep and other tabs move the run; follow its rows.
  const runId = run?.id
  useEffect(() => {
    if (!runId) return
    const reload = async () => {
      const { data } = await supabase.rpc("workflow_run", { p_run: runId })
      take(data as WorkflowResult)
    }
    const ch = supabase
      .channel(`workflow:${runId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "workflow_runs", filter: `id=eq.${runId}` }, () => void reload())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "workflow_run_events", filter: `run_id=eq.${runId}` }, () => void reload())
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [supabase, runId, take])

  // When a run finishes, refresh the page so the roster and buttons show the new state.
  useEffect(() => {
    if (!run) return
    if (lastStatus.current && lastStatus.current !== run.status && !ACTIVE.includes(run.status)) router.refresh()
    lastStatus.current = run.status
  }, [run, router])

  useEffect(() => { setAnswer("") }, [run?.need?.field])

  const start = async () => {
    setBusy(true)
    const { data, error: e } = await supabase.rpc("workflow_start", { p_workflow: workflow, p_subject: subjectId, p_input: {} })
    setBusy(false)
    if (e) { setError(e.message); return }
    take(data as WorkflowResult)
  }

  const provide = async (value: string) => {
    if (!run?.need) return
    setBusy(true)
    const { data, error: e } = await supabase.rpc("workflow_provide", { p_run: run.id, p_input: { [run.need.field]: value } })
    setBusy(false)
    if (e) { setError(e.message); return }
    take(data as WorkflowResult)
  }

  const cancel = async () => {
    if (!run) return
    setBusy(true)
    const { data } = await supabase.rpc("workflow_cancel", { p_run: run.id })
    setBusy(false)
    take(data as WorkflowResult)
  }

  const states = useMemo(() => {
    const m = new Map<string, StepState>()
    for (const e of run?.events ?? []) if (e.step) m.set(e.step, e.status)
    if (run && run.status === "running" && run.current_step && !m.has(run.current_step)) m.set(run.current_step, "current")
    return m
  }, [run])

  const active = run ? ACTIVE.includes(run.status) : false
  const finished = run && !active
  // Only show the steps this run actually reached, plus what's still ahead on its path while it's active.
  const reached = new Set((run?.events ?? []).map((e) => e.step).filter(Boolean) as string[])
  const steps = (run?.steps ?? []).filter((s) => reached.has(s.key) || s.key === run?.current_step)

  return (
    <Card id="do-it-for-me" className="scroll-mt-24 border-primary/30">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-primary" />
          {run?.title ?? title}
        </CardTitle>
        <CardDescription>
          {description ?? "One press. I run every step, tell you what's happening, and only stop if I need something from you."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!loaded ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !run ? (
          <Button onClick={start} disabled={busy} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {buttonLabel}
          </Button>
        ) : (
          <>
            <ol className="space-y-2">
              {steps.map((s) => {
                const st = states.get(s.key) ?? "pending"
                const last = [...(run.events ?? [])].reverse().find((e) => e.step === s.key)
                return (
                  <li key={s.key} className="flex items-start gap-3">
                    <span className="mt-0.5"><StepIcon state={st} /></span>
                    <div className="min-w-0">
                      <p className={cn("text-sm font-medium", st === "skipped" && "text-muted-foreground")}>{s.title}</p>
                      {last?.message && <p className="text-xs text-muted-foreground">{last.message}</p>}
                    </div>
                  </li>
                )
              })}
            </ol>

            {run.status === "waiting_input" && run.need && (
              <form
                className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3"
                onSubmit={(e) => { e.preventDefault(); if (answer.trim()) void provide(answer.trim()) }}
              >
                <p className="text-sm font-medium">{run.need.label}</p>
                {run.need.help && <p className="text-xs text-muted-foreground">{run.need.help}</p>}
                {run.need.kind === "choice" ? (
                  <div className="flex flex-wrap gap-2">
                    {(run.need.options ?? []).map((o) => (
                      <Button key={o.value} type="button" size="sm" variant="outline" disabled={busy} onClick={() => void provide(o.value)}>
                        {o.label}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <>
                    {run.need.kind === "textarea" ? (
                      <Textarea rows={6} value={answer} onChange={(e) => setAnswer(e.target.value)} />
                    ) : (
                      <Input value={answer} placeholder={run.need.example ?? undefined} onChange={(e) => setAnswer(e.target.value)} />
                    )}
                    <Button type="submit" size="sm" disabled={busy || !answer.trim()}>
                      {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Carry on
                    </Button>
                  </>
                )}
                {run.need.error && <p className="text-xs text-destructive">{run.need.error}</p>}
              </form>
            )}

            {run.status === "waiting_external" && (
              <div className="space-y-2 rounded-md border border-sky-500/40 bg-sky-500/5 p-3">
                <p className="text-sm">{run.waiting_for}</p>
                <p className="text-xs text-muted-foreground">
                  You can close this page. I keep checking by myself{run.next_check_at ? `; next look ${new Date(run.next_check_at).toLocaleString()}` : ""}.
                </p>
                <div className="flex flex-wrap gap-2">
                  {(run.outcome?.actions ?? []).map((a) => (
                    <Button key={a.href} asChild size="sm" variant="outline"><Link href={a.href}>{a.label}</Link></Button>
                  ))}
                </div>
              </div>
            )}

            {finished && (
              <div className={cn("space-y-2 rounded-md border p-3",
                run.status === "succeeded" ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5")}>
                <p className="text-sm font-medium">{run.outcome?.text}</p>
                <div className="flex flex-wrap gap-2">
                  {(run.outcome?.actions ?? []).map((a) => (
                    <Button key={a.href} asChild size="sm" variant="outline"><Link href={a.href}>{a.label}</Link></Button>
                  ))}
                  <Button size="sm" variant={run.status === "succeeded" ? "ghost" : "default"} onClick={start} disabled={busy}>
                    {run.status === "succeeded" ? "Do it again" : "Try again"}
                  </Button>
                </div>
              </div>
            )}

            {active && (
              <Button size="sm" variant="ghost" onClick={cancel} disabled={busy} className="text-muted-foreground">
                Stop
              </Button>
            )}
          </>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}
