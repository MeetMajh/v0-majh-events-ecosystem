import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { watchPath, type LiveStream } from "@/lib/streaming/kinds"

export const dynamic = "force-dynamic"

/*
  GET /api/live — everything live on MAJH right now: browser-studio streams, OBS/Mux streams and
  admin-added channels, in one shape with first-party viewer and like counts.

  The data comes from public.live_now() (migration 134); this route adds each stream's watch page.
  The live hub loads it, then reloads whenever Realtime reports a change to a stream table or to
  stream_stats.
*/
export async function GET() {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("live_now")
  if (error) {
    console.error("[api/live] live_now failed", error)
    return NextResponse.json({ error: "Could not load live streams" }, { status: 500 })
  }
  const streams = ((data ?? []) as Omit<LiveStream, "watch_path">[]).map((s) => ({
    ...s,
    watch_path: watchPath(s.kind, s.id),
  }))
  return NextResponse.json(
    { streams, at: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  )
}
