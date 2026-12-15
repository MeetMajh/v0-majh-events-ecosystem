import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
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

  try {
    const origin = siteOrigin(new URL(request.url).origin)
    const r = await startVideoUpload(user.id, {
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
