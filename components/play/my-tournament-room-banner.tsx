"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { DoorOpen, ChevronDown, ChevronUp } from "lucide-react"
import { RoomClient } from "@/components/play/room-client"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"

type MyRoom = { room_id: string; status: string; tournament_name: string; round: number | null; table: number | null; i_am_ready: boolean; no_show_at: string | null }

/* "Your match room is open" on the player controller: every open tournament room of the signed-in
   player (public.my_tournament_rooms, migration 158), refreshed when rooms change. */
export function MyTournamentRoomBanner() {
  const [rooms, setRooms] = useState<MyRoom[]>([])
  // The room runs right here in the player controller (ready check, chat, score); "Open full page" is optional.
  const [openRoom, setOpenRoom] = useState<string | null>(null)
  useEffect(() => {
    const supabase = createClient()
    const load = () => supabase.rpc("my_tournament_rooms").then(({ data }) => setRooms((data as MyRoom[] | null) ?? []))
    load()
    const ch = supabase.channel(`my-tournament-rooms-${Math.random().toString(36).slice(2, 10)}`)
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
          <div className="flex gap-2">
            <Button onClick={() => setOpenRoom(openRoom === r.room_id ? null : r.room_id)}>
              {openRoom === r.room_id ? <ChevronUp className="mr-2 h-4 w-4" /> : <ChevronDown className="mr-2 h-4 w-4" />}
              {openRoom === r.room_id ? "Hide room" : "Open room here"}
            </Button>
            <Button asChild variant="outline"><Link href={`/play/room/${r.room_id}`}><DoorOpen className="mr-2 h-4 w-4" />Full page</Link></Button>
          </div>
          {(openRoom === r.room_id || (openRoom === null && rooms.length === 1)) && (
            <div className="w-full basis-full rounded-lg border bg-background p-3">
              <RoomClient roomId={r.room_id} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
