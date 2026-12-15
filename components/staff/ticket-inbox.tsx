"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, Lock, Send } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { getIssueThread, replyToTicket, updateTicket, type TicketMessage } from "@/lib/tournament-issue-actions"

type TicketRow = {
  id: string
  category: string
  severity: "low" | "medium" | "high" | "critical"
  status: "open" | "in_progress" | "escalated" | "resolved" | "closed"
  title: string
  escalation_level: number
  affected_round: number | null
  created_at: string
  last_activity_at: string
  first_response_at: string | null
  reporter: string
  assignee: string | null
  assigned_to: string | null
  messages: number
}

const SEVERITY: Record<TicketRow["severity"], "outline" | "secondary" | "default" | "destructive"> = {
  low: "outline",
  medium: "secondary",
  high: "default",
  critical: "destructive",
}

function ago(iso: string) {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return "just now"
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`
}

/* Staff ticket inbox (migration 146): live list, thread, public replies, internal notes, status, escalate, resolve. */
export function TicketInbox({ tournamentId }: { tournamentId: string }) {
  const supabase = useMemo(() => createClient(), [])
  const [tickets, setTickets] = useState<TicketRow[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [thread, setThread] = useState<TicketMessage[]>([])
  const [reply, setReply] = useState("")
  const [internal, setInternal] = useState(false)
  const [resolution, setResolution] = useState("")
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<"open" | "all">("open")
  const [me, setMe] = useState<string | null>(null)
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? null)) }, [supabase])

  // one owner per ticket (migration 172): claim it before answering; everyone, here and in Discord, sees who has it
  async function claim(mode: "claim" | "release" | "take") {
    if (!openId) return
    setBusy(true)
    if (mode === "take") {
      const r = await updateTicket(openId, { assignTo: me ?? undefined })
      if (r.error) toast.error(r.error); else toast.success("You have this ticket now")
    } else {
      const { data, error } = await supabase.rpc("ticket_claim", { p_issue: openId, p_release: mode === "release" })
      const r = data as { ok: boolean; reason?: string; claimed_by_name?: string } | null
      if (error || !r?.ok) toast.error(r?.reason === "claimed" ? `${r.claimed_by_name ?? "Someone"} already has it` : r?.reason === "not_yours" ? "Only the owner or an organizer can release it" : error?.message ?? "Not done")
      else toast.success(mode === "claim" ? "It's yours" : "Released")
    }
    await load()
    setBusy(false)
  }

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("tournament_tickets", { p_tournament: tournamentId })
    if (!error) setTickets((data as TicketRow[]) ?? [])
  }, [supabase, tournamentId])

  const loadThread = useCallback(async (id: string) => setThread(await getIssueThread(id)), [])

  useEffect(() => {
    setTickets(null)
    setOpenId(null)
    void load()
    const ch = supabase
      .channel(`tickets:${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_issues", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [supabase, tournamentId, load])

  useEffect(() => {
    if (!openId) return
    void loadThread(openId)
    const ch = supabase
      .channel(`ticket:${openId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "tournament_issue_messages", filter: `issue_id=eq.${openId}` }, () => void loadThread(openId))
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [supabase, openId, loadThread])

  async function send() {
    if (!openId || !reply.trim()) return
    setBusy(true)
    const r = await replyToTicket(openId, reply.trim(), internal)
    if (r.error) toast.error(r.error)
    else setReply("")
    await loadThread(openId)
    await load()
    setBusy(false)
  }

  async function change(changes: Parameters<typeof updateTicket>[1], done?: string) {
    if (!openId) return
    setBusy(true)
    const r = await updateTicket(openId, changes)
    if (r.error) toast.error(r.error)
    else if (done) toast.success(done)
    await load()
    await loadThread(openId)
    setBusy(false)
  }

  if (!tickets) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  const shown = tickets.filter((t) => filter === "all" || ["open", "in_progress", "escalated"].includes(t.status))
  const current = tickets.find((t) => t.id === openId) ?? null

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr),minmax(0,1.3fr)]">
      <div className="space-y-2">
        <div className="flex gap-2 text-sm">
          <Button size="sm" variant={filter === "open" ? "default" : "outline"} onClick={() => setFilter("open")}>
            Open ({tickets.filter((t) => ["open", "in_progress", "escalated"].includes(t.status)).length})
          </Button>
          <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>
            All ({tickets.length})
          </Button>
        </div>
        {shown.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No tickets here.</p>}
        {shown.map((t) => (
          <button
            key={t.id}
            onClick={() => setOpenId(t.id)}
            className={cn("w-full rounded-lg border p-3 text-left text-sm hover:border-primary/60", t.id === openId && "border-primary")}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{t.title}</span>
              <Badge variant={SEVERITY[t.severity]}>{t.severity}</Badge>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {t.category.replace(/_/g, " ")} · {t.reporter}
              {t.affected_round ? ` · round ${t.affected_round}` : ""} · {ago(t.last_activity_at)}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
              <Badge variant="outline">{t.status.replace("_", " ")}</Badge>
              {t.status !== "resolved" && t.status !== "closed" && !t.first_response_at && (
                <Badge variant="destructive">no reply yet · {ago(t.created_at)}</Badge>
              )}
              {t.assignee && <Badge variant="secondary">{t.assignee}</Badge>}
              {t.escalation_level > 1 && <Badge variant="destructive">level {t.escalation_level}</Badge>}
            </div>
          </button>
        ))}
      </div>

      {current ? (
        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 p-2 text-sm">
            {current.assigned_to ? (
              <span>{current.assigned_to === me ? <strong>You have this ticket.</strong> : <><strong>{current.assignee ?? "Another staff member"}</strong> has this ticket. Check with them before answering.</>}</span>
            ) : (
              <span>Unclaimed: claim it so nobody else answers at the same time.</span>
            )}
            <span className="flex gap-1.5">
              {!current.assigned_to && <Button size="sm" disabled={busy} onClick={() => claim("claim")}>Claim</Button>}
              {current.assigned_to === me && <Button size="sm" variant="ghost" disabled={busy} onClick={() => claim("release")}>Release</Button>}
              {current.assigned_to && current.assigned_to !== me && <Button size="sm" variant="outline" disabled={busy} onClick={() => claim("take")}>Take over</Button>}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{current.title}</h3>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => change({ escalate: true }, "Escalated")}>
                Escalate
              </Button>
              {(["low", "medium", "high", "critical"] as const).map((sv) => (
                <Button key={sv} size="sm" variant={current.severity === sv ? "default" : "ghost"} disabled={busy} onClick={() => change({ severity: sv })}>
                  {sv}
                </Button>
              ))}
            </div>
          </div>
          <div className="max-h-80 space-y-2 overflow-y-auto rounded-md bg-muted/30 p-3 text-sm">
            {thread.map((m) => (
              <div key={m.id} className={cn("rounded-md p-2", m.internal ? "border border-dashed border-amber-500/60 bg-amber-500/5" : "bg-background")}>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {m.internal && <Lock className="h-3 w-3" />}
                  {m.author} · {new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  {m.internal && " · staff only"}
                </div>
                <div className="whitespace-pre-wrap">{m.body}</div>
              </div>
            ))}
          </div>
          <Textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder={internal ? "Internal note (players never see this)" : "Reply to the player"} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
            </label>
            <Button size="sm" onClick={send} disabled={busy || !reply.trim()}>
              <Send className="mr-1.5 h-4 w-4" /> {internal ? "Add note" : "Send reply"}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Input value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Resolution (what was decided)" className="min-w-48 flex-1" />
            <Button
              size="sm"
              disabled={busy || !resolution.trim()}
              onClick={async () => {
                await change({ status: "resolved", resolution: resolution.trim() }, "Resolved")
                setResolution("")
              }}
            >
              Resolve
            </Button>
            {current.status === "resolved" && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => change({ status: "closed" }, "Closed")}>
                Close
              </Button>
            )}
            {(current.status === "resolved" || current.status === "closed") && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => change({ status: "open" }, "Reopened")}>
                Reopen
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border p-6 text-sm text-muted-foreground">Pick a ticket to read and answer it.</div>
      )}
    </div>
  )
}
