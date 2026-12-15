import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createLiveClip } from "@/lib/media/library"

export const dynamic = "force-dynamic"

/*
  Clip a live studio stream: the last N seconds (5-120, default 30) of the recording in progress become a clip in the
  media library, owned by whoever clipped it (lib/media/library.ts createLiveClip). Ready in about a minute; the
  clip page shows "processing" until then.
*/
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: "Sign in to clip." }, { status: 401 })
  const { streamId, title, durationSeconds } = (await request.json().catch(() => ({}))) as {
    streamId?: string; title?: string; durationSeconds?: number
  }
  if (!streamId) return NextResponse.json({ ok: false, error: "Which stream?" }, { status: 400 })
  try {
    const r = await createLiveClip(user.id, streamId, title ?? "", Number(durationSeconds) || 30)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.reason }, { status: 409 })
    return NextResponse.json({ ok: true, mediaId: r.mediaId, seconds: r.seconds, mediaUrl: `/media/${r.mediaId}` })
  } catch (e) {
    console.error("[clip]", e)
    return NextResponse.json({ ok: false, error: "Couldn't make the clip. Try again in a moment." }, { status: 502 })
  }
}
