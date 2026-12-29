import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { r2Config, r2DeleteMany, r2List, r2Size } from "@/lib/storage/r2"
import { checkJob, denied, recorderToken, RECORDER_HLS_PREFIX, RECORDER_POSTER_KEY, RECORDER_VIDEO_KEY } from "@/lib/recorder/server"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/*
  POST /api/recorder/finish { job, ok, result: { bytes, seconds, recorded, outputs... }, error } (migration 236).
  A recording counts only if storage holds exactly the bytes the recorder sent (like the archive's copy check); then the database files it
  as a media library video. The broadcast's live HLS files are removed afterwards.
*/
export async function POST(request: Request) {
  const token = recorderToken(request)
  if (!token) return denied()
  const body = (await request.json().catch(() => ({}))) as { job?: string; ok?: boolean; result?: Record<string, unknown>; error?: string }
  const j = await checkJob(token, body.job)
  if (!j) return denied("not_yours")
  const admin = createAdminClient()
  const result: Record<string, unknown> = { ...(body.result ?? {}) }
  delete result.key
  let ok = body.ok === true
  let error = body.error ? String(body.error).slice(0, 400) : null

  if (ok && result.recorded === true) {
    const key = RECORDER_VIDEO_KEY(j.media_id)
    const inR2 = r2Config() ? await r2Size(key).catch(() => null) : null
    if (!inR2 || inR2 !== Number(result.bytes)) {
      ok = false
      error = `The recording didn't arrive whole: the recorder sent ${result.bytes ?? "?"} bytes, storage holds ${inR2 ?? "nothing"}.`
    } else {
      result.key = key
      result.bytes = inR2
      const poster = r2Config() ? await r2Size(RECORDER_POSTER_KEY(j.media_id)).catch(() => null) : null
      result.poster = !!poster
    }
  }
  const { data, error: rpcError } = await admin.rpc("recorder_finish", { p_token: token, p_job: j.id, p_ok: ok, p_result: result, p_error: error })
  if (rpcError) return NextResponse.json({ ok: false, reason: rpcError.message }, { status: 500 })

  if (j.kind === "broadcast" && r2Config()) {
    try { await r2DeleteMany(await r2List(RECORDER_HLS_PREFIX(j.id))) } catch (e) { console.warn("[recorder] hls cleanup", j.id, e) }
  }
  return NextResponse.json(data)
}
