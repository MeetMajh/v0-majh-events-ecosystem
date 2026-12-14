import { NextRequest, NextResponse } from "next/server"
import { getPublicRounds, getPublicTournament } from "@/lib/tournament-public-data"

/* Bracket overlay data (public): the top cut's rounds if there is one, else the latest Swiss round's pairings. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const t = await getPublicTournament(slug)
  if (!t) return NextResponse.json({ error: "Tournament not found" }, { status: 404 })
  const rounds = await getPublicRounds(t.id)
  const elim = rounds.filter((r) => r.type !== "swiss")
  return NextResponse.json({
    tournament: { name: t.name, slug: t.slug },
    mode: elim.length ? "bracket" : "pairings",
    rounds: elim.length ? elim : rounds.slice(-1),
  }, { headers: { "Cache-Control": "no-store" } })
}
