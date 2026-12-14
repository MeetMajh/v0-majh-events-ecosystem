"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { LifeBuoy, Send, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { getIssueThread, openTicket, replyToTicket, type TicketMessage } from "@/lib/tournament-issue-actions"

/*
  A player asks the tournament staff for help (migration 146): an extension (D-038: say so before the
  10-minute no-show window), a no-show, a judge call, a dispute, a technical problem or a conduct report.
  Their tickets and the staff's replies appear here live. Staff-only notes never reach players.
*/

const KINDS = [
  { key: "extension_request", label: "I need more time", title: "Extension request", severity: "high" },
  { key: "no_show", label: "My opponent hasn't shown up", title: "Opponent no-show", severity: "high" },
  { key: "judge_call", label: "Rules question / judge call", title: "Judge call", severity: "medium" },
  { key: "dispute", label: "We disagree on the result", title: "Result dispute", severity: "medium" },
  { key: "technical", label: "Technical problem", title: "Technical problem", severity: "medium" },
  { key: "conduct", label: "Report conduct", title: "Conduct report", severity: "high" },
  { key: "other", label: "Something else", title: "Help needed", severity: "low" },
] as const

type MyTicket = { id: string; title: string; status: string; category: string; last_activity_at: string }

export function PlayerHelp({ tournamentId, matchId }: { tournamentId: string; matchId?: string | null }) {
  const supabase = useMemo(() => createClient(), [])
  const [kind, setKind] = useState<(typeof KINDS)[number] | null>(null)
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [mine, setMine] = useState<MyTicket[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [thread, setThread] = useState<TicketMessage[]>([])
  const [reply, setReply] = useState("")

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase
      .from("tournament_issues")
      .select("id, title, status, category, last_activity_at")
      .eq("tournament_id", tournamentId)
      .eq("reported_by", user.id)
      .order("last_activity_at", { ascending: false })
    setMine((data as MyTicket[]) ?? [])
  }, [supabase, tournamentId])

  useEffect(() => {
    void load()
    const ch = supabase
      .channel(`my-tickets:${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_issues", filter: `tournament_id=eq.${tournamentId}` }, () => void load())
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [supabase, tournamentId, load])

  useEffect(() => {
    if (!openId) return
    void getIssueThread(openId).then(setThread)
    const ch = supabase
      .channel(`my-ticket:${openId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "tournament_issue_messages", filter: `issue_id=eq.${openId}` }, () =>
        void getIssueThread(openId).then(setThread),
      )
      .subscribe()
    return () => void supabase.removeChannel(ch)
  }, [supabase, openId])

  async function submit() {
    if (!kind) return
    setBusy(true)
    const r = await openTicket({ tournamentId, category: kind.key, title: kind.title, body: message.trim(), matchId, severity: kind.severity })
    if (r.error) toast.error(r.error)
    else {
      toast.success("Sent to the tournament staff.")
      setKind(null)
      setMessage("")
      setOpenId(r.issueId ?? null)
    }
    await load()
    setBusy(false)
  }

  async function sendReply() {
    if (!openId || !reply.trim()) return
    const r = await replyToTicket(openId, reply.trim())
    if (r.error) toast.error(r.error)
    else setReply("")
    setThread(await getIssueThread(openId))
  }

  return (
    <div className="space-y-4">
      {!kind ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <LifeBuoy className="h-4 w-4 text-primary" /> Need a TO?
          </p>
          <div className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <Button key={k.key} size="sm" variant="outline" onClick={() => setKind(k)}>
                {k.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Running late or having connection trouble? Ask for more time before the 10-minute no-show window ends.
          </p>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-medium">{kind.label}</p>
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="Tell the staff what's happening" />
          <div className="flex gap-2">
            <Button size="sm" onClick={submit} disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />} Send to staff
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setKind(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mine.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Your tickets</p>
          {mine.map((t) => (
            <div key={t.id} className="rounded-md border p-2 text-sm">
              <button className="flex w-full items-center justify-between text-left" onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                <span>{t.title}</span>
                <Badge variant={t.status === "resolved" || t.status === "closed" ? "secondary" : "default"}>{t.status.replace("_", " ")}</Badge>
              </button>
              {openId === t.id && (
                <div className="mt-2 space-y-2">
                  {thread.map((m) => (
                    <div key={m.id} className="rounded bg-muted/40 p-2">
                      <div className="text-xs text-muted-foreground">{m.author}</div>
                      <div className="whitespace-pre-wrap">{m.body}</div>
                    </div>
                  ))}
                  {t.status !== "closed" && (
                    <div className="flex gap-2">
                      <Input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply" onKeyDown={(e) => e.key === "Enter" && sendReply()} />
                      <Button size="sm" onClick={sendReply} disabled={!reply.trim()}>
                        Send
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
