import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { r2Presign, r2Request } from "@/lib/storage/r2"
import { RECORDER_HLS_PREFIX } from "@/lib/recorder/server"

export const dynamic = "force-dynamic"

/*
  GET /api/live/recorder/<job>/index.m3u8: the in-app live video of a broadcast made by MAJH Recorder (migration 236). Public while the
  broadcast runs (tournament broadcasts are public). The playlist is read from storage and each segment line is replaced by a short-lived
  link straight to storage, so the video itself never passes through the app.
*/
export async function GET(_request: Request, { params }: { params: Promise<{ job: string; file: string }> }) {
  const { job, file } = await params
  if (!/^[0-9a-f-]{36}$/.test(job) || file !== "index.m3u8") return NextResponse.json({ error: "Not found." }, { status: 404 })
  const { data } = await createAdminClient().rpc("recorder_live_job", { p_job: job })
  const live = (data as { live?: boolean } | null)?.live === true
  if (!live) return NextResponse.json({ error: "This broadcast isn't live." }, { status: 404 })
  const prefix = RECORDER_HLS_PREFIX(job)
  const res = await r2Request("GET", `${prefix}index.m3u8`, { timeoutMs: 10_000 }).catch(() => null)
  if (!res?.ok) return NextResponse.json({ error: "The live video is starting." }, { status: 404 })
  const text = await res.text()
  const out = text.split("\n").map((line) => {
    const l = line.trim()
    if (!l || l.startsWith("#")) return line
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(l)) return ""
    return r2Presign("GET", `${prefix}${l}`, 10 * 60)
  }).join("\n")
  return new NextResponse(out, { headers: { "content-type": "application/vnd.apple.mpegurl", "cache-control": "no-store" } })
}
