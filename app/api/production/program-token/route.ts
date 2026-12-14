import { NextRequest, NextResponse } from "next/server"
import { AccessToken } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"

/*
  The program page's pass into the feature table's match room. The page runs inside LiveKit egress with
  no signed-in user, so it presents the production key; public.production_program checks it and says
  which room is on air. The token only watches (hidden, no publishing).
*/
export async function GET(request: NextRequest) {
  const t = request.nextUrl.searchParams.get("t")
  const key = request.nextUrl.searchParams.get("key")
  if (!t || !key) return NextResponse.json({ ok: false, reason: "missing" }, { status: 400 })
  const { data } = await createAdminClient().rpc("production_program", { p_tournament: t, p_key: key })
  const prog = data as { ok: boolean; reason?: string; room_name?: string | null; feature_match_id?: string | null; technical_difficulties?: boolean } | null
  if (!prog?.ok) return NextResponse.json({ ok: false, reason: prog?.reason ?? "refused" }, { status: 403 })
  // seats: player 1 on the left, player 2 on the right (same as the scoreboard)
  let seats: (string | null)[] = [null, null]
  if (prog.feature_match_id) {
    const { data: m } = await createAdminClient().from("tournament_matches").select("player1_id, player2_id").eq("id", prog.feature_match_id).maybeSingle()
    seats = [m?.player1_id ?? null, m?.player2_id ?? null]
  }
  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL
  const apiKey = process.env.LIVEKIT_API_KEY
  const secret = process.env.LIVEKIT_API_SECRET
  if (!prog.room_name || !url || !apiKey || !secret) {
    return NextResponse.json({ ok: true, room: null, featureMatchId: prog.feature_match_id ?? null, seats, slate: !!prog.technical_difficulties })
  }
  const token = new AccessToken(apiKey, secret, { identity: `program-${t}`, name: "MAJH Broadcast", ttl: "8h" })
  token.addGrant({ room: prog.room_name, roomJoin: true, canPublish: false, canPublishData: false, canSubscribe: true, hidden: true })
  return NextResponse.json({ ok: true, room: prog.room_name, token: await token.toJwt(), url, featureMatchId: prog.feature_match_id, seats, slate: !!prog.technical_difficulties })
}
