import Link from "next/link"
import { Swords, Users, Video } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import type { QueueGame } from "@/lib/play/types"

export const dynamic = "force-dynamic"
export const metadata = { title: "Play: find a match" }

/** The open queue's front door (D-029): pick a game, get a 1v1. */
export default async function PlayPage() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("queue_counts")
  const games = (data as QueueGame[] | null) ?? []
  return (
    <div className="container mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">Find a match</h1>
        <p className="text-muted-foreground">
          Casual 1v1 sparring: pick your game, get paired, swap IDs, play. Unranked, no prizes. 13+.{" "}
          <Link href="/play/history" className="underline">
            My record
          </Link>
        </p>
      </div>
      <Link href="/play/friend" className="group flex items-center justify-between gap-4 rounded-lg border border-primary/40 bg-primary/5 p-5 transition hover:border-primary">
        <div>
          <div className="text-lg font-semibold group-hover:text-primary">Play a friend on camera</div>
          <p className="text-sm text-muted-foreground">
            Paper Magic, Pokémon, Yu-Gi-Oh! or any game: make a private room, send the link, play with your webcams on MAJH.
          </p>
        </div>
        <Video className="h-6 w-6 shrink-0 text-primary" />
      </Link>
      <div className="grid gap-4 sm:grid-cols-2">
        {games.map((g) => (
          <Link key={g.slug} href={`/play/${g.slug}`} className="group rounded-lg border p-5 transition hover:border-primary/60">
            <div className="text-lg font-semibold group-hover:text-primary">{g.name}</div>
            <div className="mt-2 flex gap-4 text-sm text-muted-foreground">
              <span className="flex items-center gap-1">
                <Users className="h-4 w-4" /> {g.waiting} waiting
              </span>
              <span className="flex items-center gap-1">
                <Swords className="h-4 w-4" /> {g.playing} playing
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
