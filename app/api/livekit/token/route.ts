import { NextRequest, NextResponse } from "next/server"
import { AccessToken, TrackSource } from "livekit-server-sdk"
import { createClient } from "@/lib/supabase/server"

/*
  LiveKit access tokens. The database decides who may join which room and as what
  (public.livekit_grant, migration 165): match rooms are for their two players (publish) and the
  tournament's staff (watch, hidden); studio rooms for their host (publish) and viewers (watch).
  The browser can no longer choose to publish (the old `isHost` flag is ignored).
*/

const REASONS: Record<string, string> = {
  sign_in_required: "Sign in to join this room.",
  not_a_tournament_room: "This room doesn't exist.",
  video_rooms_paused: "Video rooms are paused on the platform right now.",
  not_your_match: "Only the two players and this tournament's staff can join this match room.",
  private_stream: "This stream is private.",
  unknown_room: "This room doesn't exist.",
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: REASONS.sign_in_required }, { status: 401 })

  const { roomName, device } = (await request.json().catch(() => ({}))) as { roomName?: string; device?: string }
  if (!roomName || typeof roomName !== "string" || roomName.length > 120) {
    return NextResponse.json({ error: "Room name required" }, { status: 400 })
  }

  const apiKey = process.env.LIVEKIT_API_KEY
  const apiSecret = process.env.LIVEKIT_API_SECRET
  const url = process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL
  if (!apiKey || !apiSecret || !url) {
    return NextResponse.json({ error: "Video isn't set up on the server (LiveKit address or keys missing)." }, { status: 503 })
  }

  const { data, error } = await supabase.rpc("livekit_grant", { p_room: roomName })
  const grant = data as { ok: boolean; reason?: string; kind?: string; can_publish?: boolean; can_subscribe?: boolean; hidden?: boolean; name?: string } | null
  if (error || !grant?.ok) {
    return NextResponse.json({ error: REASONS[grant?.reason ?? ""] ?? error?.message ?? "Not allowed", reason: grant?.reason }, { status: 403 })
  }

  /*
    device "screen": the MAJH app's native screen share (mobile/plugins/screen-broadcast). It joins as a second,
    screen-only participant of the same person (`<user id>#screen`), so the web page stays connected as itself and the
    room shows the screen in that person's panel. Only someone allowed to publish in this room gets one.
  */
  if (device === "screen") {
    if (!grant.can_publish) {
      return NextResponse.json({ error: "Only a player in this room, or the stream's host, can share a screen here.", reason: "not_publisher" }, { status: 403 })
    }
    const screen = new AccessToken(apiKey, apiSecret, { identity: `${user.id}#screen`, name: `${grant.name ?? "Player"} (screen)`, ttl: "6h" })
    screen.addGrant({
      room: roomName, roomJoin: true, canPublish: true,
      canPublishSources: [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      canPublishData: false, canSubscribe: false,
    })
    return NextResponse.json({ token: await screen.toJwt(), url, kind: "screen" })
  }

  const token = new AccessToken(apiKey, apiSecret, { identity: user.id, name: grant.name ?? "Player", ttl: "6h" })
  token.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: !!grant.can_publish,
    canPublishSources: grant.can_publish
      ? [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
      : [],
    canPublishData: !!grant.can_publish,
    canSubscribe: !!grant.can_subscribe,
    hidden: !!grant.hidden,
  })

  return NextResponse.json({ token: await token.toJwt(), url, kind: grant.kind })
}
