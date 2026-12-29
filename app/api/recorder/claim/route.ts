import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { siteUrl } from "@/lib/site-url"
import { denied, recorderToken, RECORDER_HLS_PREFIX, RECORDER_POSTER_KEY, RECORDER_VIDEO_KEY } from "@/lib/recorder/server"

export const dynamic = "force-dynamic"

type Job = { id: string; kind: "broadcast" | "page_record"; tournament_id: string | null; media_id: string; attempts: number
  params: { path?: string; max_seconds?: number; title?: string; record?: boolean; hls?: boolean } }

/*
  POST /api/recorder/claim { version, host } -> the recorder's next job, or none (it also says the recorder is alive).
  For a broadcast it gets a fresh program-page pass (the previous one stops working) and the enabled destinations' RTMP addresses.
*/
export async function POST(request: Request) {
  const token = recorderToken(request)
  if (!token) return denied()
  const body = (await request.json().catch(() => ({}))) as { version?: string; host?: Record<string, unknown> }
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("recorder_claim", { p_token: token, p_version: String(body.version ?? "").slice(0, 40), p_host: body.host ?? {} })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 500 })
  const r = data as { ok: boolean; reason?: string; job: Job | null; resumed?: boolean; paused?: boolean }
  if (!r.ok) return denied(r.reason)
  if (!r.job) return NextResponse.json({ ok: true, job: null, paused: !!r.paused })

  const j = r.job
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || siteUrl()
  let url: string
  let outputs: string[] = []
  if (j.kind === "broadcast") {
    if (!j.tournament_id) return NextResponse.json({ ok: false, reason: "broadcast_without_tournament" }, { status: 500 })
    const { data: key, error: keyErr } = await admin.rpc("production_key_issue", { p_tournament: j.tournament_id })
    if (keyErr || !key) {
      await admin.rpc("recorder_finish", { p_token: token, p_job: j.id, p_ok: false, p_result: {}, p_error: "Could not issue the program page's pass." })
      return NextResponse.json({ ok: true, job: null })
    }
    url = `${origin}/overlay/program/${j.tournament_id}?key=${encodeURIComponent(String(key))}`
    const { data: dests } = await admin.rpc("production_outputs", { p_tournament: j.tournament_id })
    outputs = ((dests ?? []) as { rtmp_url: string; stream_key: string }[]).map((d) => `${d.rtmp_url.replace(/\/$/, "")}/${d.stream_key}`)
  } else {
    url = `${origin}${j.params.path ?? "/"}`
  }
  return NextResponse.json({
    ok: true,
    job: {
      id: j.id, kind: j.kind, resumed: !!r.resumed, attempt: j.attempts, url, outputs,
      max_seconds: Math.max(60, Number(j.params.max_seconds ?? 3600)),
      record: j.params.record !== false, hls: j.kind === "broadcast" && j.params.hls !== false,
      keys: { video: RECORDER_VIDEO_KEY(j.media_id), poster: RECORDER_POSTER_KEY(j.media_id), hls_prefix: RECORDER_HLS_PREFIX(j.id) },
    },
  })
}
