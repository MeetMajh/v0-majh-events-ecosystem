"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { AlertTriangle, Loader2, Ticket, Users, FileText, Gamepad2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TicketInbox } from "@/components/staff/ticket-inbox"
import { StaffManager } from "@/components/staff/staff-manager"
import { RoundStatusCard } from "@/components/staff/round-status-card"

type DeskTournament = {
  id: string
  name: string
  slug: string
  status: string
  my_role: "organizer" | "to" | "moderator"
  open_tickets: number
  urgent_tickets: number
  disputes: number
  current_round: { number: number; status: string; end_time: string | null } | null
}

const ROLE_LABEL = { organizer: "Organizer", to: "TO", moderator: "Moderator" } as const

export function StaffPortal() {
  const supabase = useMemo(() => createClient(), [])
  const [desk, setDesk] = useState<DeskTournament[] | null>(null)
  // ?tournament=<id>&tab=staff opens a tournament directly (e.g. "Add Staff" in the tournament controller)
  const params = useSearchParams()
  const [selected, setSelected] = useState<string | null>(params.get("tournament"))
  const wantTab = params.get("tab")
  const [tab, setTab] = useState<"tickets" | "round" | "staff">(wantTab === "staff" || wantTab === "round" ? wantTab : "tickets")

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("my_staff_desk")
    const list = ((data as { tournaments?: DeskTournament[] } | null)?.tournaments ?? []) as DeskTournament[]
    setDesk(list)
    setSelected((cur) => cur ?? list.find((t) => t.status === "in_progress")?.id ?? list[0]?.id ?? null)
  }, [supabase])

  useEffect(() => {
    void load()
    // Any ticket change refreshes the counts (Realtime shows only tickets you're allowed to see).
    const ch = supabase
      .channel(`staff-desk-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_issues" }, () => void load())
      .subscribe()
    const t = setInterval(() => void load(), 30000)
    return () => {
      clearInterval(t)
      void supabase.removeChannel(ch)
    }
  }, [supabase, load])

  if (!desk) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (desk.length === 0) {
    return (
      <div className="rounded-lg border p-6 text-muted-foreground">
        You aren't organizing or staffing any tournaments right now. An organizer can add you as a TO or moderator from
        this portal.
      </div>
    )
  }
  const current = desk.find((t) => t.id === selected) ?? desk[0]
  const askedButNotStaff = !!selected && !desk.some((t) => t.id === selected)

  return (
    <div className="space-y-4">
    {askedButNotStaff && (
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        You're not on the staff of the tournament that link pointed to, so it isn't listed. Its organizer can add you
        as a TO or moderator.
      </div>
    )}
    <div className="grid gap-6 lg:grid-cols-[300px,1fr]">
      <div className="space-y-2">
        {desk.map((t) => (
          <button
            key={t.id}
            onClick={() => setSelected(t.id)}
            className={cn("w-full rounded-lg border p-3 text-left transition hover:border-primary/60", t.id === current.id && "border-primary")}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{t.name}</span>
              <Badge variant="outline">{ROLE_LABEL[t.my_role]}</Badge>
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
              <span>{t.status.replace("_", " ")}</span>
              {t.current_round && <span>· Round {t.current_round.number} {t.current_round.status}</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {t.open_tickets > 0 && (
                <Badge variant="secondary" className="gap-1">
                  <Ticket className="h-3 w-3" /> {t.open_tickets} open
                </Badge>
              )}
              {t.urgent_tickets > 0 && (
                <Badge variant="destructive" className="gap-1">
                  <AlertTriangle className="h-3 w-3" /> {t.urgent_tickets} urgent
                </Badge>
              )}
              {t.disputes > 0 && <Badge variant="destructive">{t.disputes} disputed</Badge>}
            </div>
          </button>
        ))}
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">{current.name}</h2>
          <div className="flex flex-wrap gap-2">
            {current.my_role !== "moderator" && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/dashboard/tournaments/${current.id}`}>
                  <Gamepad2 className="mr-1.5 h-4 w-4" /> Run the tournament
                </Link>
              </Button>
            )}
            {current.my_role !== "moderator" && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/dashboard/tournaments/${current.id}/review`}>
                  <FileText className="mr-1.5 h-4 w-4" /> Review
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div className="flex gap-1 border-b">
          {(
            [
              ["tickets", "Tickets"],
              ["round", "Round check"],
              ...(current.my_role === "organizer" ? [["staff", "Staff"]] : []),
            ] as [typeof tab, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === k ? "border-primary font-medium" : "border-transparent text-muted-foreground")}
            >
              {k === "staff" && <Users className="mr-1 inline h-3.5 w-3.5" />}
              {label}
            </button>
          ))}
        </div>
        {tab === "tickets" && <TicketInbox tournamentId={current.id} />}
        {tab === "round" && <RoundStatusCard tournamentId={current.id} canClose={current.my_role !== "moderator"} />}
        {tab === "staff" && current.my_role === "organizer" && <StaffManager tournamentId={current.id} />}
        {tab === "staff" && current.my_role !== "organizer" && (
          <p className="text-sm text-muted-foreground">Only the organizer side can add or remove staff for this tournament.</p>
        )}
      </div>
    </div>
    </div>
  )
}
