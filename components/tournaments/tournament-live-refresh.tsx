"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"

/*
  Keeps a server-rendered tournament page live: when the referee changes this tournament's rounds,
  matches, standings, announcements, participants, tickets or rooms (all in the Realtime publication,
  migration 160), the page re-fetches. Changes arriving together are batched into one refresh.
*/
const TABLES = [
  "tournament_rounds", "tournament_matches", "tournament_player_stats", "tournament_announcements",
  "tournament_participants", "tournament_registrations", "tournament_phases", "tournament_issues",
] as const

export function TournamentLiveRefresh({ tournamentId }: { tournamentId: string }) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const supabase = createClient()
    const bump = () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => router.refresh(), 400)
    }
    let ch = supabase.channel(`tournament-live-${tournamentId}-${Math.random().toString(36).slice(2, 10)}`)
    for (const table of TABLES) {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `tournament_id=eq.${tournamentId}` }, bump)
    }
    ch = ch.on("postgres_changes", { event: "*", schema: "public", table: "match_rooms" }, bump)
    ch.subscribe()
    // a slow safety net in case the socket drops
    const poll = setInterval(bump, 60000)
    return () => { clearInterval(poll); if (timer.current) clearTimeout(timer.current); supabase.removeChannel(ch) }
  }, [tournamentId, router])
  return null
}
