"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { HandCoins } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { createClient } from "@/lib/supabase/client"
import { usd } from "@/lib/tips"
import { cn } from "@/lib/utils"

export type OverlayAlert = { id: string; title: string; body: string | null; amount_cents: number | null; show_seconds: number; created_at: string }

/*
  On-stream alerts (migration 211, overlay_alerts). New alerts arrive by Realtime (with a 5-second check as a backstop),
  queue up and show one at a time for show_seconds. An alert hidden by the board's owner disappears at once.
*/
export function TipAlerts({ boardId, contained = false }: { boardId: string; contained?: boolean }) {
  const [queue, setQueue] = useState<OverlayAlert[]>([])
  const [current, setCurrent] = useState<OverlayAlert | null>(null)
  const seen = useRef(new Set<string>())
  const since = useRef(new Date().toISOString())

  const fetchNew = useCallback(async () => {
    const { data } = await createClient().from("overlay_alerts").select("id, title, body, amount_cents, show_seconds, created_at")
      .eq("board_id", boardId).gt("created_at", since.current).order("created_at").limit(20)
    const fresh = ((data as OverlayAlert[] | null) ?? []).filter((a) => !seen.current.has(a.id))
    if (!fresh.length) return
    fresh.forEach((a) => seen.current.add(a.id))
    since.current = fresh[fresh.length - 1].created_at
    setQueue((q) => [...q, ...fresh])
  }, [boardId])

  useEffect(() => {
    const supabase = createClient()
    const ch = supabase.channel(`overlay-alerts-${boardId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "overlay_alerts", filter: `board_id=eq.${boardId}` }, () => void fetchNew())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "overlay_alerts", filter: `board_id=eq.${boardId}` }, (p) => {
        const row = p.new as { id: string; hidden: boolean }
        if (row.hidden) {
          setQueue((q) => q.filter((a) => a.id !== row.id))
          setCurrent((c) => (c?.id === row.id ? null : c))
        }
      })
      .subscribe()
    const t = setInterval(() => void fetchNew(), 5000)
    return () => { clearInterval(t); supabase.removeChannel(ch) }
  }, [boardId, fetchNew])

  useEffect(() => {
    if (current || queue.length === 0) return
    const [next, ...rest] = queue
    setCurrent(next)
    setQueue(rest)
  }, [current, queue])

  useEffect(() => {
    if (!current) return
    const t = setTimeout(() => setCurrent(null), Math.max(3, current.show_seconds) * 1000)
    return () => clearTimeout(t)
  }, [current])

  if (!current) return null
  return (
    <div className={cn("pointer-events-none inset-x-0 top-[8%] z-50 flex justify-center", contained ? "absolute" : "fixed")}>
      <div className="animate-in fade-in zoom-in-95 flex max-w-[60%] items-center gap-4 rounded-2xl border border-amber-300/60 bg-black/85 px-6 py-4 text-white shadow-2xl">
        <HandCoins className="h-10 w-10 shrink-0 text-amber-300" />
        <div className="min-w-0">
          <p className={cn("font-bold", contained ? "text-sm" : "text-3xl")}>{current.title}</p>
          {current.body && <p className={cn("text-white/85", contained ? "text-xs" : "text-xl")}>&ldquo;{current.body}&rdquo;</p>}
        </div>
      </div>
    </div>
  )
}

/* On the board's controller: recent tip alerts, with Hide for a rude message or a mistake (the tip itself is unaffected). */
export function TipAlertsCard({ boardId }: { boardId: string }) {
  const [rows, setRows] = useState<OverlayAlert[]>([])
  const load = useCallback(async () => {
    const { data } = await createClient().from("overlay_alerts").select("id, title, body, amount_cents, show_seconds, created_at")
      .eq("board_id", boardId).order("created_at", { ascending: false }).limit(10)
    setRows((data as OverlayAlert[] | null) ?? [])
  }, [boardId])
  useEffect(() => {
    void load()
    const supabase = createClient()
    const ch = supabase.channel(`alerts-card-${boardId}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "overlay_alerts", filter: `board_id=eq.${boardId}` }, () => void load())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [boardId, load])
  const hide = async (id: string) => {
    const { data } = await createClient().rpc("overlay_alert_hide", { p_alert: id })
    if ((data as { ok?: boolean } | null)?.ok) setRows((r) => r.filter((a) => a.id !== id))
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Tip alerts</CardTitle>
        <CardDescription>Tips to you or a player on this board pop up on the overlay. Turn tips on in <Link href="/dashboard/tips" className="underline">Tips</Link>.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.length === 0 && <p className="text-muted-foreground">No tip alerts yet.</p>}
        {rows.map((a) => (
          <div key={a.id} className="flex items-start gap-2 rounded-md border p-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{a.title}</p>
              {a.body && <p className="text-xs text-muted-foreground">&ldquo;{a.body}&rdquo;</p>}
              <p className="text-xs text-muted-foreground">{new Date(a.created_at).toLocaleString()}{a.amount_cents ? ` · ${usd(a.amount_cents)}` : ""}</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => void hide(a.id)}>Hide</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
