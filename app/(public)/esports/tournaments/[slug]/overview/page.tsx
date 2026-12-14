import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Crown, Film, Medal, Swords, Trophy, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { createAdminClient } from "@/lib/supabase/server"
import { ShareLinkButton } from "@/components/tournaments/share-link-button"
import { PastBroadcasts } from "@/components/tournaments/past-broadcasts"
import {
  getPublicRounds, getPublicStandings, getPublicTournament, type PublicMatch, type PublicPlayer, type PublicRound,
} from "@/lib/tournament-public-data"

export const dynamic = "force-dynamic"

/*
  The one-page tournament overview to share: who won, final placings, every round's results, the top-cut bracket,
  replays and the event in numbers. Public; names and results only (no e-mails, no money), like the D-040 public review.
*/

export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await props.params
  const t = await getPublicTournament(slug)
  if (!t) return { title: "Tournament overview" }
  const d = `${t.game ?? "Tournament"} · ${t.players} players · ${t.status === "completed" ? "final results" : "live results"}`
  return { title: `${t.name}: overview | MAJH Events`, description: d, openGraph: { title: `${t.name}: overview`, description: d } }
}

const STATUS: Record<string, string> = { registration: "Registration open", in_progress: "In progress", completed: "Completed", cancelled: "Cancelled", draft: "Draft" }
const FORMAT: Record<string, string> = { swiss: "Swiss", single_elimination: "Single elimination", double_elimination: "Double elimination", round_robin: "Round robin" }

function roundLabel(r: PublicRound, elim: PublicRound[]) {
  if (r.type === "swiss") return `Swiss round ${r.number}`
  const left = elim.length - elim.indexOf(r)
  return left === 1 ? "Final" : left === 2 ? "Semifinals" : left === 3 ? "Quarterfinals" : `Top cut round ${elim.indexOf(r) + 1}`
}

function Name({ p, bold }: { p: PublicPlayer | null; bold?: boolean }) {
  return <span className={bold ? "font-semibold" : ""}>{p?.name ?? "TBD"}</span>
}

function MatchLine({ m }: { m: PublicMatch }) {
  const w1 = m.done && m.winnerId && m.winnerId === m.p1?.id
  const w2 = m.done && m.winnerId && m.winnerId === m.p2?.id
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{m.table != null ? `Table ${m.table}` : ""}</span>
      <span className="flex-1 truncate text-right"><Name p={m.p1} bold={!!w1} /></span>
      <span className="w-20 shrink-0 text-center tabular-nums">
        {m.isBye ? "bye" : m.done ? `${m.p1Wins}-${m.p2Wins}${m.draws ? `-${m.draws}` : ""}` : "playing"}
      </span>
      <span className="flex-1 truncate">{m.isBye ? <span className="text-muted-foreground">-</span> : <Name p={m.p2} bold={!!w2} />}</span>
    </div>
  )
}

export default async function TournamentOverviewPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params
  const t = await getPublicTournament(slug)
  if (!t) notFound()

  const db = createAdminClient()
  const [standings, rounds, { data: results }, { data: report }] = await Promise.all([
    getPublicStandings(t.id),
    getPublicRounds(t.id),
    db.from("tournament_results").select("user_id, final_position").eq("tournament_id", t.id).order("final_position"),
    db.from("tournament_reports").select("body").eq("tournament_id", t.id).eq("audience", "public").maybeSingle(),
  ])

  // final placings: the finalized results (bracket-aware) when there are some, else the Swiss standings
  const byId = new Map(standings.map((s) => [s.player.id, s]))
  const allPlayers = new Map<string, PublicPlayer>()
  for (const r of rounds) for (const m of r.matches) for (const p of [m.p1, m.p2]) if (p) allPlayers.set(p.id, p)
  for (const s of standings) allPlayers.set(s.player.id, s.player)
  const placings = results?.length
    ? results.map((r) => ({ place: r.final_position, player: allPlayers.get(r.user_id) ?? { id: r.user_id, name: "Player", avatar: null }, stat: byId.get(r.user_id) }))
    : standings.map((s) => ({ place: s.rank, player: s.player, stat: s }))
  const champion = t.status === "completed" ? placings[0] : null

  const swiss = rounds.filter((r) => r.type === "swiss")
  const elim = rounds.filter((r) => r.type !== "swiss")
  const review = (report?.body as { review?: Record<string, any> } | null)?.review
  const matchesTotal = rounds.reduce((n, r) => n + r.matches.filter((m) => !m.isBye).length, 0)

  return (
    <div className="container mx-auto max-w-5xl space-y-8 px-4 py-8 print:py-0">
      {/* header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href={`/esports/tournaments/${slug}`} className="text-sm text-muted-foreground hover:text-primary print:hidden">← Tournament page</Link>
          <h1 className="mt-1 text-3xl font-black tracking-tight md:text-4xl">{t.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {t.game && <Badge variant="secondary">{t.game}</Badge>}
            <Badge variant="outline">{FORMAT[t.format] ?? t.format}{t.format === "swiss" && elim.length ? ` + top ${elim[0].matches.length * 2}` : ""}</Badge>
            <Badge variant={t.status === "completed" ? "default" : "outline"}>{STATUS[t.status] ?? t.status}</Badge>
            {t.startDate && <span>{new Date(t.startDate).toLocaleDateString(undefined, { dateStyle: "long" })}</span>}
          </div>
        </div>
        <div className="flex gap-2">
          <ShareLinkButton title={`${t.name}: overview`} text={champion ? `${champion.player.name} won ${t.name}` : t.name} />
          {t.status === "in_progress" && <Button asChild size="sm"><Link href={`/esports/tournaments/${slug}/live`}>Watch live</Link></Button>}
        </div>
      </div>

      {/* champion and podium */}
      {placings.length > 0 && (
        <section className="grid gap-3 sm:grid-cols-3">
          {placings.slice(0, 3).map((p, i) => (
            <div key={p.player.id} className={`rounded-xl border p-4 ${i === 0 && champion ? "border-amber-400/60 bg-amber-400/10" : ""}`}>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                {i === 0 ? <Crown className="h-4 w-4 text-amber-400" /> : <Medal className="h-4 w-4" />}
                {i === 0 && champion ? "Champion" : `#${p.place}`}
              </p>
              <p className="mt-1 truncate text-xl font-bold">{p.player.name}</p>
              {p.stat && <p className="text-sm text-muted-foreground">{p.stat.matchWins}-{p.stat.matchLosses}{p.stat.matchDraws ? `-${p.stat.matchDraws}` : ""} · {p.stat.points} pts</p>}
            </div>
          ))}
        </section>
      )}

      {/* the event in numbers */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { icon: Users, label: "Players", value: t.players },
          { icon: Swords, label: "Matches", value: matchesTotal },
          { icon: Trophy, label: "Rounds", value: `${swiss.length}${elim.length ? ` + ${elim.length} cut` : ""}` },
          { icon: Film, label: "Event length", value: review?.event?.duration_minutes != null ? `${Math.floor(review.event.duration_minutes / 60)}h ${review.event.duration_minutes % 60}m` : "-" },
        ].map((x) => (
          <div key={x.label} className="rounded-xl border p-4">
            <x.icon className="h-4 w-4 text-muted-foreground" />
            <p className="mt-2 text-2xl font-bold">{x.value}</p>
            <p className="text-xs text-muted-foreground">{x.label}</p>
          </div>
        ))}
      </section>

      {/* top cut */}
      {elim.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Top cut</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {elim.map((r) => (
              <div key={r.id} className="space-y-2">
                <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">{roundLabel(r, elim)}</p>
                {r.matches.map((m) => <MatchLine key={m.id} m={m} />)}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* final standings */}
      {placings.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">{t.status === "completed" ? "Final standings" : "Standings"}</h2>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <tr><th className="p-2">#</th><th className="p-2">Player</th><th className="p-2 text-right">Record</th><th className="p-2 text-right">Points</th><th className="p-2 text-right">OMW%</th></tr>
              </thead>
              <tbody>
                {placings.map((p) => (
                  <tr key={p.player.id} className="border-t">
                    <td className="p-2 font-semibold">{p.place}</td>
                    <td className="p-2">{p.player.name}{p.stat?.dropped && <span className="ml-2 text-xs text-muted-foreground">(dropped)</span>}</td>
                    <td className="p-2 text-right tabular-nums">{p.stat ? `${p.stat.matchWins}-${p.stat.matchLosses}${p.stat.matchDraws ? `-${p.stat.matchDraws}` : ""}` : "-"}</td>
                    <td className="p-2 text-right tabular-nums">{p.stat?.points ?? "-"}</td>
                    <td className="p-2 text-right tabular-nums">{p.stat ? `${(p.stat.omw * 100).toFixed(1)}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* every Swiss round */}
      {swiss.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Rounds</h2>
          {[...swiss].reverse().map((r, i) => (
            <details key={r.id} open={i === 0} className="rounded-xl border p-3">
              <summary className="cursor-pointer font-semibold">{roundLabel(r, elim)} <span className="text-sm font-normal text-muted-foreground">· {r.matches.filter((m) => m.done).length}/{r.matches.length} done</span></summary>
              <div className="mt-3 space-y-2">{r.matches.map((m) => <MatchLine key={m.id} m={m} />)}</div>
            </details>
          ))}
        </section>
      )}

      {/* replays */}
      <section className="space-y-3 print:hidden">
        <h2 className="text-xl font-bold">Broadcast</h2>
        <PastBroadcasts tournamentId={t.id} />
        <p className="text-sm text-muted-foreground">
          Replays of the tournament broadcast appear here once processed. <Link className="underline" href={`/esports/tournaments/${slug}/live`}>Live page</Link>
          {review ? <> · <Link className="underline" href={`/esports/tournaments/${slug}/review`}>Event review</Link></> : null}
        </p>
      </section>

      {!placings.length && !rounds.length && (
        <p className="rounded-xl border p-6 text-center text-muted-foreground">Results appear here once the first round is paired.</p>
      )}
    </div>
  )
}
