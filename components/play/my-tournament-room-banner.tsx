"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { DoorOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"

type MyRoom = { room_id: string; status: string; tournament_name: string; round: number | null; table: number | null; i_am_ready: boolean; no_show_at: string | null }

/* "Your match room is open" on the player controller: every open tournament room of the signed-in
   player (public.my_tournament_rooms, migration 158), refreshed when rooms change. */
export function MyTournamentRoomBanner() {
  const [rooms, setRooms] = useState<MyRoom[]>([])
  useEffect(() => {
    const supabase = createClient()
    const load = () => supabase.rpc("my_tournament_rooms").then(({ data }) => setRooms((data as MyRoom[] | null) ?? []))
    load()
    const ch = supabase.channel("my-tournament-rooms")
      .on("postgres_changes", { event: "*", schema: "public", table: "match_rooms" }, load)
      .subscribe()
    const t = setInterval(load, 30000)
    return () => { clearInterval(t); supabase.removeChannel(ch) }
  }, [])
  if (rooms.length === 0) return null
  return (
    <div className="space-y-2">
      {rooms.map((r) => (
        <div key={r.room_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/60 bg-primary/5 p-4">
          <div>
            <p className="font-semibold">Your match room is open</p>
            <p className="text-sm text-muted-foreground">
              {r.tournament_name} · Round {r.round ?? "?"}{r.table ? ` · Table ${r.table}` : ""} ·{" "}
              {r.status === "playing" ? "playing" : r.i_am_ready ? "you're ready, waiting for your opponent" : "ready up before the no-show clock runs out"}
            </p>
          </div>
          <Button asChild><Link href={`/play/room/${r.room_id}`}><DoorOpen className="mr-2 h-4 w-4" />Go to room</Link></Button>
        </div>
      ))}
    </div>
  )
}
