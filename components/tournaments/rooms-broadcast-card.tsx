"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { DoorOpen, Radio, Star, ArrowUpCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  Organizer/TO controls for match rooms and the feature table (migrations 155, 158):
  - Rooms: Off | On | Automatic for paid events (default). With rooms on, every pairing of a started round gets
    a room with the no-show clock (D-038); "Open rooms now" does it for a round already running.
  - Feature match + backup: the feature table the broadcast shows, and a standby to switch to when the
    featured pair can't stream ("Use backup"). Overlays follow it live (/overlay/tournament/<slug>/match).
*/

type Match = { id: string; table_number: number | null; is_bye: boolean; player1: { display_name: string } | null; player2: { display_name: string } | null }

const REASONS: Record<string, string> = {
  organizer_or_to_only: "Only this tournament's organizer or TOs can change this.",
  backup_must_differ_from_feature: "The backup has to be a different match from the feature.",
  no_backup_set: "Pick a backup match first.",
  match_not_in_tournament: "That match isn't in this tournament.",
}

export function RoomsBroadcastCard({ tournamentId, tournamentSlug, roundId, matches }: {
  tournamentId: string; tournamentSlug: string; roundId: string | null; matches: Match[]
}) {
  const supabase = createClient()
  const { toast } = useToast()
  const [mode, setMode] = useState<string>("auto_paid")
  const [minutes, setMinutes] = useState<number>(10)
  const [feature, setFeature] = useState<string | null>(null)
  const [backup, setBackup] = useState<string | null>(null)
  const playable = matches.filter((m) => !m.is_bye && m.player1 && m.player2)
  const label = (m: Match) => `${m.table_number ? `Table ${m.table_number}: ` : ""}${m.player1?.display_name ?? "?"} vs ${m.player2?.display_name ?? "?"}`

  const load = useCallback(async () => {
    const [{ data: t }, { data: st }] = await Promise.all([
      supabase.from("tournaments").select("match_rooms, no_show_minutes").eq("id", tournamentId).maybeSingle(),
      supabase.rpc("broadcast_state", { p_tournament: tournamentId }),
    ])
    if (t) { setMode(t.match_rooms); setMinutes(t.no_show_minutes) }
    const s = st as { feature_match_id?: string | null; backup_match_id?: string | null } | null
    setFeature(s?.feature_match_id ?? null); setBackup(s?.backup_match_id ?? null)
  }, [supabase, tournamentId])
  useEffect(() => { load() }, [load])

  const say = (data: unknown, error: { message: string } | null, done: string) => {
    const res = data as { ok?: boolean; reason?: string; opened?: number } | null
    if (error || res?.ok === false) { toast({ title: "Not saved", description: REASONS[res?.reason ?? ""] || error?.message || res?.reason, variant: "destructive" }); return false }
    toast({ title: done }); load(); return true
  }

  return (
    <Card className="m-6 mb-0">
      <CardHeader className="pb-3"><CardTitle className="text-base">Match rooms and feature table</CardTitle></CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium"><DoorOpen className="h-4 w-4" />Match rooms</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
            <span className="block text-xs text-muted-foreground">When rooms open</span>
            <Select value={mode} onValueChange={async (v) => { const { data, error } = await supabase.rpc("tournament_set_room_mode", { p_tournament: tournamentId, p_mode: v, p_no_show_minutes: null }); say(data, error, "Room setting saved") }}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto_paid">Automatic for paid events</SelectItem>
                <SelectItem value="on">On for this tournament</SelectItem>
                <SelectItem value="off">Off</SelectItem>
              </SelectContent>
            </Select>
            </label>
            <label className="space-y-1">
            <span className="block text-xs text-muted-foreground">No-show timer (minutes to ready up)</span>
            <Select value={String(minutes)} onValueChange={async (v) => { const { data, error } = await supabase.rpc("tournament_set_room_mode", { p_tournament: tournamentId, p_mode: mode, p_no_show_minutes: Number(v) }); say(data, error, "No-show time saved") }}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>{[5, 10, 15, 20].map((n) => <SelectItem key={n} value={String(n)}>{n} minutes</SelectItem>)}</SelectContent>
            </Select>
            </label>
          </div>
          <Button size="sm" variant="outline" disabled={!roundId}
            onClick={async () => { const { data, error } = await supabase.rpc("tournament_open_rooms", { p_round: roundId }); say(data, error, `Rooms opened: ${(data as { opened?: number } | null)?.opened ?? 0}`) }}>
            Open rooms for this round now
          </Button>
          <p className="text-xs text-muted-foreground">
            Players who don&apos;t ready up in time lose 2-0 and you get a no-show ticket to review. An &quot;I need more time&quot;
            request holds the automatic win for you to decide.
          </p>
        </div>
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium"><Radio className="h-4 w-4" />Feature table</p>
          <Select value={feature ?? "none"} onValueChange={async (v) => { const { data, error } = await supabase.rpc("broadcast_control", { p_tournament: tournamentId, p_action: "set_feature", p_payload: { match_id: v === "none" ? null : v } }); say(data, error, "Feature match set") }}>
            <SelectTrigger><Star className="mr-2 h-4 w-4" /><SelectValue placeholder="Feature match" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No feature match</SelectItem>
              {playable.map((m) => <SelectItem key={m.id} value={m.id}>{label(m)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={backup ?? "none"} onValueChange={async (v) => { const { data, error } = await supabase.rpc("broadcast_control", { p_tournament: tournamentId, p_action: "set_backup", p_payload: { match_id: v === "none" ? null : v } }); say(data, error, "Backup set") }}>
            <SelectTrigger><SelectValue placeholder="Backup feature match" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No backup</SelectItem>
              {playable.filter((m) => m.id !== feature).map((m) => <SelectItem key={m.id} value={m.id}>Backup · {label(m)}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!backup}
              onClick={async () => { const { data, error } = await supabase.rpc("broadcast_control", { p_tournament: tournamentId, p_action: "promote_backup", p_payload: {} }); say(data, error, "Backup is now the feature match") }}>
              <ArrowUpCircle className="mr-1.5 h-4 w-4" />Use backup (featured pair can&apos;t stream)
            </Button>
            <Button size="sm" variant="ghost" asChild><Link href={`/overlay/tournament/${tournamentSlug}/match`} target="_blank">Feature overlay</Link></Button>
            <Button size="sm" variant="ghost" asChild><Link href="/dashboard/admin/broadcast">Broadcast desk</Link></Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

