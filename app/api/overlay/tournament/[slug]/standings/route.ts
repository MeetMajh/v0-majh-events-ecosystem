import { NextRequest, NextResponse } from "next/server"
import { getPublicRounds, getPublicStandings, getPublicTournament } from "@/lib/tournament-public-data"

/* Standings overlay data (public): the referee's derived standings, current round and player count. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const t = await getPublicTournament(slug)
  if (!t) return NextResponse.json({ error: "Tournament not found" }, { status: 404 })
  const [standings, rounds] = await Promise.all([getPublicStandings(t.id, 16), getPublicRounds(t.id)])
  const swiss = rounds.filter((r) => r.type === "swiss")
  return NextResponse.json({
    tournament: { name: t.name, currentRound: swiss.at(-1)?.number ?? 0, totalPlayers: t.players },
    standings: standings.map((s) => ({
      rank: s.rank, player: s.player, points: s.points, matchWins: s.matchWins, matchLosses: s.matchLosses,
      gameWins: s.gameWins, gameLosses: s.gameLosses, opponentWinPercentage: Math.round(s.omw * 1000) / 10,
    })),
    settings: { primaryColor: "#8b5cf6", accentColor: "#f5c542", backgroundOpacity: 0.85, showTop: 8 },
  }, { headers: { "Cache-Control": "no-store" } })
}
