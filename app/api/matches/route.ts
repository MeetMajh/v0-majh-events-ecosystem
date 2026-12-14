import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams
  const isFeature = searchParams.get("feature") === "true"
  
  const supabase = await createClient()

  // tournament_matches is the real match table (the old "matches" table is empty and its profile links don't exist)
  let query = supabase
    .from("tournament_matches")
    .select(`
      id,
      table_number,
      status,
      player1_wins,
      player2_wins,
      round:tournament_rounds(round_number),
      player1:profiles!tournament_matches_player1_id_fkey(id, display_name),
      player2:profiles!tournament_matches_player2_id_fkey(id, display_name),
      tournament:tournaments(id, name, slug)
    `)
    .in("status", ["in_progress", "pending"])
    .order("created_at", { ascending: false })
    .limit(10)

  if (isFeature) {
    query = query.eq("is_feature_match", true)
  }

  const { data, error } = await query

  if (error) {
    console.error("Error fetching matches:", error)
    return NextResponse.json({ data: [] })
  }

  // Transform data for the frontend
  const matches = (data || []).map((m: any) => ({
    id: m.id,
    round_number: (Array.isArray(m.round) ? m.round[0] : m.round)?.round_number ?? null,
    table_number: m.table_number,
    status: m.status,
    player1_name: (Array.isArray(m.player1) ? m.player1[0] : m.player1)?.display_name || "TBD",
    player2_name: (Array.isArray(m.player2) ? m.player2[0] : m.player2)?.display_name || "TBD",
    player1_score: m.player1_wins,
    player2_score: m.player2_wins,
    tournament_name: (Array.isArray(m.tournament) ? m.tournament[0] : m.tournament)?.name || "Unknown Tournament",
    tournament_slug: (Array.isArray(m.tournament) ? m.tournament[0] : m.tournament)?.slug,
  }))

  return NextResponse.json({ data: matches })
}
