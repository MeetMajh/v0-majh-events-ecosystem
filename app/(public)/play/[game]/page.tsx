import { Suspense } from "react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { QueueClient } from "@/components/play/queue-client"
import type { QueueGame } from "@/lib/play/types"

export const dynamic = "force-dynamic"

async function loadGame(slug: string): Promise<QueueGame | null> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("queue_counts")
  return ((data as QueueGame[] | null) ?? []).find((g) => g.slug === slug) ?? null
}

export async function generateMetadata(props: { params: Promise<{ game: string }> }) {
  const { game } = await props.params
  const g = await loadGame(game)
  return { title: g ? `${g.name}: find a match` : "Play" }
}

/** Deep link /play/<game> (D-030): opens the queue with the game chosen; guests can look. */
export default async function PlayGamePage(props: { params: Promise<{ game: string }> }) {
  const { game } = await props.params
  const g = await loadGame(game)
  if (!g) notFound()
  return (
    <div className="container mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-1">
        <Link href="/play" className="text-sm text-muted-foreground hover:text-primary">
          ← All games
        </Link>
        <h1 className="text-3xl font-bold">{g.name}</h1>
      </div>
      <Suspense>
        <QueueClient game={g} />
      </Suspense>
    </div>
  )
}
