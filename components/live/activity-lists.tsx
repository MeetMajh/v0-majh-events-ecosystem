"use client"

import Link from "next/link"
import useSWR from "swr"
import { Calendar, Eye, Heart, MessageSquare, Play, Share2, Swords, Trophy, Users, Video } from "lucide-react"
import { Badge } from "@/components/ui/badge"

/*
  Real site activity for the live hub's tabs and the home page strip (GET /api/live/activity), so a tab with nothing
  on air still shows what happened most recently: videos people are watching, results just in, rooms playing now,
  events coming up and events just finished. Refreshes every 30 seconds.
*/

export type ActivityMedia = {
  id: string; title: string; type: string; thumbnail: string | null; duration: number | null
  views: number; likes: number; comments: number; shares: number; at: string; game: string | null; href: string
}
export type LiveActivity = {
  hotMedia: ActivityMedia[]
  newMedia: ActivityMedia[]
  replays: ActivityMedia[]
  playing: { game: string; slug: string | null; spar: number; friend: number }[]
  waiting: { game: string; slug: string; waiting: number }[]
  recentResults: { id: string; at: string; p1: string; p2: string; p1Wins: number; p2Wins: number; draws: number; tournament: string | null; href: string | null }[]
  upcoming: { id: string; name: string; status: string; start: string | null; paid: boolean; game: string | null; href: string }[]
  recentEvents: { id: string; name: string; end: string | null; game: string | null; href: string }[]
}

const fetcher = (url: string) => fetch(url).then((r) => r.json())

export function useLiveActivity() {
  const { data } = useSWR<LiveActivity>("/api/live/activity", fetcher, { refreshInterval: 30000 })
  return data
}

const ago = (iso: string | null) => {
  if (!iso) return ""
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "Date to be set"
const TYPE: Record<string, string> = { clip: "Clip", highlight: "Highlight", vod: "Replay", full_match: "Broadcast", tutorial: "Tutorial", video: "Video", image: "Image" }

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-2 mt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</h4>
}

export function MediaList({ title, items }: { title: string; items: ActivityMedia[] }) {
  if (!items.length) return null
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <div className="space-y-2">
        {items.map((m) => (
          <Link key={m.id} href={m.href} className="flex gap-3 rounded-xl border border-border bg-card p-2 transition hover:border-primary/50">
            <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-muted">
              {m.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.thumbnail} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center"><Play className="h-5 w-5 text-muted-foreground/40" /></div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-medium text-foreground">{m.title}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                <Badge variant="outline" className="px-1 py-0 text-[10px]">{TYPE[m.type] ?? "Video"}</Badge>
                <span className="flex items-center gap-0.5"><Eye className="h-3 w-3" />{m.views}</span>
                <span className="flex items-center gap-0.5"><Heart className="h-3 w-3" />{m.likes}</span>
                {m.comments > 0 && <span className="flex items-center gap-0.5"><MessageSquare className="h-3 w-3" />{m.comments}</span>}
                {m.shares > 0 && <span className="flex items-center gap-0.5"><Share2 className="h-3 w-3" />{m.shares}</span>}
                <span>{ago(m.at)}</span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}

export function ResultsList({ items }: { items: LiveActivity["recentResults"] }) {
  if (!items.length) return null
  return (
    <div>
      <SectionTitle>Results just in</SectionTitle>
      <div className="space-y-2">
        {items.map((r) => {
          const body = (
            <>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate font-medium">{r.p1}</span>
                <span className="shrink-0 font-bold text-muted-foreground">{r.p1Wins} - {r.p2Wins}{r.draws ? ` - ${r.draws}` : ""}</span>
                <span className="truncate text-right font-medium">{r.p2}</span>
              </div>
              <p className="mt-1 truncate text-[11px] text-muted-foreground">{r.tournament ?? "Tournament"} · {ago(r.at)}</p>
            </>
          )
          return r.href ? (
            <Link key={r.id} href={r.href} className="block rounded-xl border border-border bg-card p-3 transition hover:border-primary/50">{body}</Link>
          ) : (
            <div key={r.id} className="rounded-xl border border-border bg-card p-3">{body}</div>
          )
        })}
      </div>
    </div>
  )
}

export function PlayingNow({ activity }: { activity: LiveActivity }) {
  const rows = activity.playing
  const waiting = activity.waiting
  return (
    <div>
      <SectionTitle>Playing on MAJH right now</SectionTitle>
      {rows.length === 0 && waiting.length === 0 ? (
        <Link href="/play" className="block rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground transition hover:border-primary/50">
          Nobody is in a casual match this minute. <span className="font-medium text-primary">Start one</span>: the queue or a friends room.
        </Link>
      ) : (
        <div className="space-y-2">
          {rows.map((p) => (
            <Link key={p.game} href={p.slug ? `/play/${p.slug}` : "/play"} className="flex items-center justify-between rounded-xl border border-border bg-card p-3 text-sm transition hover:border-primary/50">
              <span className="flex items-center gap-2 font-medium"><Swords className="h-4 w-4 text-primary" />{p.game}</span>
              <span className="text-xs text-muted-foreground">
                {p.spar > 0 && `${p.spar} queue match${p.spar === 1 ? "" : "es"}`}
                {p.spar > 0 && p.friend > 0 && " · "}
                {p.friend > 0 && <><Video className="mr-0.5 inline h-3 w-3" />{p.friend} on camera</>}
              </span>
            </Link>
          ))}
          {waiting.map((w) => (
            <Link key={w.slug} href={`/play/${w.slug}`} className="flex items-center justify-between rounded-xl border border-primary/40 bg-primary/5 p-3 text-sm transition hover:border-primary">
              <span className="flex items-center gap-2 font-medium"><Users className="h-4 w-4 text-primary" />{w.game}</span>
              <span className="text-xs">{w.waiting} waiting for an opponent: join</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

export function UpcomingEvents({ items }: { items: LiveActivity["upcoming"] }) {
  if (!items.length) return null
  return (
    <div>
      <SectionTitle>Open and coming up</SectionTitle>
      <div className="space-y-2">
        {items.map((t) => (
          <Link key={t.id} href={t.href} className="block rounded-xl border border-border bg-card p-3 transition hover:border-primary/50">
            <div className="mb-1 flex items-center gap-2">
              <Badge variant={t.status === "in_progress" ? "destructive" : "secondary"} className="text-[10px]">
                {t.status === "in_progress" ? "LIVE" : "Registration open"}
              </Badge>
              {t.game && <Badge variant="outline" className="text-[10px]">{t.game}</Badge>}
              {t.paid && <Badge variant="outline" className="text-[10px]">Paid entry</Badge>}
            </div>
            <p className="text-sm font-semibold">{t.name}</p>
            <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground"><Calendar className="h-3 w-3" />{when(t.start)}</p>
          </Link>
        ))}
      </div>
    </div>
  )
}

export function RecentEvents({ items }: { items: LiveActivity["recentEvents"] }) {
  if (!items.length) return null
  return (
    <div>
      <SectionTitle>Just finished</SectionTitle>
      <div className="space-y-2">
        {items.map((t) => (
          <Link key={t.id} href={t.href} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-sm transition hover:border-primary/50">
            <span className="flex min-w-0 items-center gap-2"><Trophy className="h-4 w-4 shrink-0 text-yellow-500" /><span className="truncate font-medium">{t.name}</span></span>
            <span className="shrink-0 text-[11px] text-muted-foreground">Results · {ago(t.end)}</span>
          </Link>
        ))}
      </div>
    </div>
  )
}
