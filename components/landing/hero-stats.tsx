"use client"

import Link from "next/link"
import useSWR from "swr"
import { createClient } from "@/lib/supabase/client"

/*
  The home page's headline numbers, counted live by public.platform_stats() (migration 181):
    members        accounts on MAJH (banned accounts excluded)
    games played   finished casual and friends matches + confirmed tournament matches (byes excluded)
    events hosted  tournaments that have run or are running
  Refreshed every minute, so the numbers grow as people join and play. Each one links to where it comes from.
*/
type Stats = { members: number; games_played: number; events_hosted: number }

async function load(): Promise<Stats | null> {
  const { data } = await createClient().rpc("platform_stats")
  return (data as Stats | null) ?? null
}

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n)

export function HeroStats() {
  const { data } = useSWR("platform_stats", load, { refreshInterval: 60_000 })
  const stats = [
    { value: data?.members, label: "Members", href: "/esports/leaderboards" },
    { value: data?.games_played, label: "Games played", href: "/play" },
    { value: data?.events_hosted, label: "Events hosted", href: "/esports/tournaments" },
  ]
  return (
    <div className="mt-8 flex flex-wrap items-center justify-center gap-8 md:gap-12">
      {stats.map((s) => (
        <Link key={s.label} href={s.href} className="group flex flex-col items-center gap-1">
          <span className="text-2xl font-bold tabular-nums text-foreground transition group-hover:text-primary md:text-3xl">
            {s.value == null ? "…" : fmt(s.value)}
          </span>
          <span className="text-xs text-muted-foreground">{s.label}</span>
        </Link>
      ))}
    </div>
  )
}
