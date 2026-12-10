import { NextResponse } from "next/server"

/*
  Retired 2026-12-10. Viewers were tracked with join/leave calls here (public.stream_viewers),
  which missed every closed tab and phone lock. Views are now heartbeats to
  POST /api/watch/<kind>/<id>/view (migration 134: stream_view_sessions / stream_stats).
*/
export async function POST() {
  return NextResponse.json(
    { error: "Viewer tracking moved to /api/watch/studio/<id>/view" },
    { status: 410 },
  )
}
