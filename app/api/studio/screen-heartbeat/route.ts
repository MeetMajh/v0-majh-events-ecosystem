import { NextRequest, NextResponse } from "next/server"
import { TokenVerifier } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"
import { retryWaitingRecording } from "@/lib/streaming/recording"

/*
  Keeps a MAJH Studio stream live while its host plays a game with the MAJH app's screen share running.

  On a phone the Studio page is in the background while the game is in front, so its own 30-second heartbeat
  (/api/studio/session, action "heartbeat") can stop, and the sweep would end the stream after 3 minutes. The app's
  native screen share (mobile/plugins/screen-broadcast) posts here instead, every 30 s, with the screen pass it was
  given by /api/livekit/token (device "screen"). The pass is signed with our LiveKit secret, names the room and the
  person (`<user id>#screen`), and expires on its own, so no other credential is needed.
*/
export async function POST(request: NextRequest) {
  const apiKey = process.env.LIVEKIT_API_KEY
  const apiSecret = process.env.LIVEKIT_API_SECRET
  if (!apiKey || !apiSecret) return NextResponse.json({ error: "Video isn't set up on the server." }, { status: 503 })

  const auth = request.headers.get("authorization") ?? ""
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : ""
  if (!token) return NextResponse.json({ error: "Screen pass required" }, { status: 401 })

  let identity = ""
  let room = ""
  try {
    const claims = await new TokenVerifier(apiKey, apiSecret).verify(token)
    identity = claims.sub ?? ""
    room = claims.video?.room ?? ""
  } catch {
    return NextResponse.json({ error: "That screen pass isn't valid any more." }, { status: 401 })
  }
  if (!identity.endsWith("#screen") || !room) return NextResponse.json({ error: "Not a screen pass" }, { status: 403 })
  const userId = identity.slice(0, -"#screen".length)

  const admin = createAdminClient()
  // only studio rooms have a stream to keep alive; match rooms have no sweep to beat
  const { data: session } = await admin
    .from("stream_sessions")
    .select("id")
    .eq("livekit_room_name", room)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!session) return NextResponse.json({ live: false, reason: "not_a_studio_room" })

  const { data: alive, error } = await admin.rpc("stream_publisher_heartbeat", { p_session: session.id, p_user: userId })
  if (error) {
    console.error("[studio/screen-heartbeat]", error)
    return NextResponse.json({ error: "Heartbeat failed" }, { status: 500 })
  }
  if (alive === true) await retryWaitingRecording(session.id, new URL(request.url).origin)
  return NextResponse.json({ live: alive === true })
}
