import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { isStreamKind, isUuid } from "@/lib/streaming/kinds"
import { viewerIpHash } from "@/lib/streaming/server"

/*
  POST /api/watch/<kind>/<id>/view   { viewerKey, action?: "beat" | "leave" }

  A viewer's heartbeat: the watch page sends "beat" when playback starts and every 30 seconds
  while the video plays and the tab is visible, and "leave" (with sendBeacon) when the page closes.
  The database (public.stream_heartbeat, migration 134) counts views, unique viewers, watching-now
  and watch time, ignores beats closer than 20 seconds apart, and refuses a 21st viewer session
  from one address on a stream within an hour. Counts are published to Realtime (stream_stats).
*/
export async function POST(request: NextRequest, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params
  if (!isStreamKind(kind) || !isUuid(id)) {
    return NextResponse.json({ error: "Unknown stream" }, { status: 404 })
  }

  let body: { viewerKey?: string; action?: string } = {}
  try {
    body = JSON.parse((await request.text()) || "{}")
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  const viewerKey = body.viewerKey
  if (typeof viewerKey !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(viewerKey)) {
    return NextResponse.json({ error: "viewerKey is required" }, { status: 400 })
  }

  const admin = createAdminClient()

  if (body.action === "leave") {
    const { error } = await admin.rpc("stream_leave", { p_kind: kind, p_stream: id, p_viewer_key: viewerKey })
    if (error) console.error("[watch/view] leave failed", error)
    return NextResponse.json({ ok: !error })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data, error } = await admin.rpc("stream_heartbeat", {
    p_kind: kind,
    p_stream: id,
    p_viewer_key: viewerKey,
    p_user: user?.id ?? null,
    p_ip_hash: viewerIpHash(request),
  })
  if (error) {
    console.error("[watch/view] heartbeat failed", error)
    return NextResponse.json({ error: "Could not record the view" }, { status: 500 })
  }
  const result = data as { ok: boolean; reason?: string; stats?: unknown }
  if (!result.ok) {
    const status = result.reason === "rate_limited" ? 429 : 404
    return NextResponse.json(result, { status })
  }
  return NextResponse.json(result)
}
