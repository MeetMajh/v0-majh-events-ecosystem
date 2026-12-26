import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { startVideoUpload, type NewVideo } from "@/lib/media/library"
import { siteOrigin } from "@/lib/discord/core"

export const dynamic = "force-dynamic"

/*
  Start a video upload into the media library (lib/media/library.ts). Returns a one-time Mux address; the browser
  PUTs the file there directly, so there is no size limit from our server (Vercel caps a request at 4.5 MB). The video
  shows as "processing" to its owner until Mux finishes, then goes live (the Mux webhook calls markMediaReady).
*/
const TYPES = ["clip", "highlight", "vod", "full_match", "tutorial", "video"] as const

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Sign in to upload." }, { status: 401 })

  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const title = String(b.title ?? "").trim()
  if (!title) return NextResponse.json({ error: "Give the video a title." }, { status: 400 })
  const type = TYPES.includes(b.media_type as (typeof TYPES)[number]) ? (b.media_type as NewVideo["mediaType"]) : "video"
  const visibility = ["public", "unlisted", "private"].includes(String(b.visibility)) ? (b.visibility as NewVideo["visibility"]) : "public"
  const scheduled = typeof b.scheduled_live_at === "string" && !Number.isNaN(Date.parse(b.scheduled_live_at)) ? b.scheduled_live_at : null

  // The streamer's own device recording of a studio stream the cloud recorder couldn't record (LiveKit out of
  // recording minutes or recorders): it becomes that stream's replay. Only the streamer, only once, never over a
  // cloud recording.
  let streamId: string | null = null
  let replay: { title: string; visibility: NewVideo["visibility"]; gameId: string | null } | null = null
  if (typeof b.stream_id === "string" && b.stream_id) {
    const admin = createAdminClient()
    const { data: s } = await admin.from("stream_sessions")
      .select("id, user_id, title, visibility, game_id, started_at, livekit_egress_id, mux_vod_playback_id")
      .eq("id", b.stream_id).maybeSingle()
    if (!s || s.user_id !== user.id) return NextResponse.json({ error: "That isn't your stream." }, { status: 403 })
    if (s.livekit_egress_id || s.mux_vod_playback_id) {
      return NextResponse.json({ error: "This stream was recorded in the cloud, so its replay is already on its way.", reason: "already_recorded" }, { status: 409 })
    }
    const { data: existing } = await admin.from("player_media").select("id").eq("stream_id", s.id).eq("media_type", "vod").maybeSingle()
    if (existing) return NextResponse.json({ error: "This stream already has a replay.", reason: "already_recorded" }, { status: 409 })
    const day = s.started_at ? new Date(s.started_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : ""
    streamId = s.id
    replay = { title: `${s.title || "MAJH stream"}${day ? ` (${day})` : ""}`, visibility: s.visibility === "public" ? "public" : "unlisted", gameId: s.game_id ?? null }
    await admin.from("stream_sessions").update({
      recording_status: "processing", recording_note: "Uploading the recording made on the streamer's device.", updated_at: new Date().toISOString(),
    }).eq("id", s.id)
  }

  try {
    const origin = siteOrigin(new URL(request.url).origin)
    const r = await startVideoUpload(user.id, replay ? {
      title: replay.title,
      description: "The full stream, recorded on the streamer's device.",
      mediaType: "vod",
      category: "stream",
      visibility: replay.visibility,
      gameId: replay.gameId,
      streamId,
    } : {
      title,
      description: typeof b.description === "string" ? b.description : null,
      mediaType: type,
      category: typeof b.category === "string" ? b.category : null,
      visibility,
      gameId: typeof b.game_id === "string" && b.game_id ? b.game_id : null,
      scheduledLiveAt: scheduled,
    }, request.headers.get("origin") ?? origin)
    return NextResponse.json({ ok: true, ...r, mediaUrl: `/media/${r.mediaId}` })
  } catch (e) {
    console.error("[media] start upload", e)
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not start the upload." }, { status: 502 })
  }
}
