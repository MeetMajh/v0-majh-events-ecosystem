import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "crypto"
import { AccessToken } from "livekit-server-sdk"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { isRecorderKey } from "@/lib/streaming/recorder-key"
import { generateLiveKitToken } from "@/lib/majh-studio-actions"
import { featureRunning, notRunningMessage } from "@/lib/switches"

/*
  LiveKit access for MAJH Studio streams.

    POST { sessionId, role: "publisher" }  the stream's owner, to send their screen/camera/mic
    POST { sessionId, role: "viewer" }     anyone (signed in or not) watching a live public stream

  Rooms are T-STREAM metered usage (switch `tstream_rooms`, provider cap D-025). Per D-037 a cap
  stops NEW sessions only: a publisher is checked when going live, never when reconnecting to a
  stream that is already live, and new viewers are refused once the cap is reached while the
  broadcaster and existing viewers carry on.
*/

type Role = "publisher" | "viewer"

export async function POST(request: NextRequest) {
  let body: { sessionId?: string; role?: Role; recorderKey?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  const sessionId = body.sessionId
  const role: Role = body.role === "publisher" ? "publisher" : "viewer"
  if (!sessionId) {
    return NextResponse.json({ error: "sessionId is required" }, { status: 400 })
  }

  // LiveKit's recorder (web egress of /overlay/studio/stream/<id>): hidden, watch-only, this one stream only
  if (body.recorderKey) {
    if (!isRecorderKey(sessionId, body.recorderKey)) return NextResponse.json({ error: "Not allowed" }, { status: 403 })
    const { data: s } = await createAdminClient()
      .from("stream_sessions").select("livekit_room_name, status").eq("id", sessionId).maybeSingle()
    if (!s?.livekit_room_name || s.status !== "live") return NextResponse.json({ error: "This stream is not live" }, { status: 409 })
    const wsUrl = (process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "").trim()
    const at = new AccessToken((process.env.LIVEKIT_API_KEY ?? "").trim(), (process.env.LIVEKIT_API_SECRET ?? "").trim(), {
      identity: `recorder:${sessionId.slice(0, 8)}:${randomUUID().slice(0, 6)}`, name: "Recorder", ttl: "12h",
    })
    at.addGrant({ room: s.livekit_room_name, roomJoin: true, canPublish: false, canPublishData: false, canSubscribe: true, hidden: true, recorder: true })
    return NextResponse.json({ token: await at.toJwt(), wsUrl, roomName: s.livekit_room_name, isOwner: false, recorder: true })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // RLS shows public sessions to everyone and a person's own sessions to them.
  const { data: session, error } = await supabase
    .from("stream_sessions")
    .select("id, user_id, status, visibility, livekit_room_name, ended_at")
    .eq("id", sessionId)
    .maybeSingle()

  if (error || !session) {
    return NextResponse.json({ error: "Stream not found" }, { status: 404 })
  }
  if (!session.livekit_room_name) {
    return NextResponse.json({ error: "This stream has no video room. Start a new stream from the studio." }, { status: 409 })
  }

  const isOwner = !!user && session.user_id === user.id

  if (role === "publisher") {
    if (!isOwner) {
      return NextResponse.json({ error: "Only the stream's owner can broadcast to it" }, { status: 403 })
    }
    if (session.ended_at) {
      return NextResponse.json({ error: "This stream has ended. Start a new one." }, { status: 409 })
    }
    // Going live is a new session: check the switch and the monthly cap. Reconnecting to a stream
    // that is already live is never refused (D-037).
    if (session.status !== "live") {
      const running = await featureRunning("tstream_rooms", { db: supabase })
      if (!running.running) {
        return NextResponse.json(
          { error: notRunningMessage(running) ?? "Live streaming is unavailable right now." },
          { status: 503 },
        )
      }
    }
  } else {
    if (session.status !== "live") {
      return NextResponse.json({ error: "This stream is not live" }, { status: 409 })
    }
    if (session.visibility !== "public" && !isOwner) {
      return NextResponse.json({ error: "This stream is private" }, { status: 403 })
    }
    if (!isOwner) {
      const running = await featureRunning("tstream_rooms", { db: supabase })
      if (!running.running) {
        return NextResponse.json(
          { error: notRunningMessage(running) ?? "Watching here is unavailable right now." },
          { status: 503 },
        )
      }
    }
  }

  let displayName = "Viewer"
  if (user) {
    const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle()
    displayName = profile?.display_name || user.email?.split("@")[0] || "Viewer"
  }

  // Identities must be unique per connection, or a second tab would kick the first.
  const identity =
    role === "publisher" ? `host:${user!.id}` : user ? `viewer:${user.id}:${randomUUID().slice(0, 8)}` : `guest:${randomUUID()}`

  try {
    const { token, wsUrl } = await generateLiveKitToken({
      roomName: session.livekit_room_name,
      participantName: role === "publisher" ? displayName : displayName,
      participantIdentity: identity,
      canPublish: role === "publisher",
      canSubscribe: true,
    })
    // isOwner: the broadcaster watching their own stream. Their player stays muted, or their
    // shared audio would pick up its own playback and loop (feedback).
    return NextResponse.json({ token, wsUrl, roomName: session.livekit_room_name, isOwner })
  } catch (err) {
    console.error("[studio/token] could not create a LiveKit token", err)
    return NextResponse.json({ error: "Live video is not configured on this server" }, { status: 500 })
  }
}
