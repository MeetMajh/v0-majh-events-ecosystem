import { NextResponse } from "next/server"
import { r2Config, r2MultipartAbort, r2MultipartComplete, r2MultipartStart, r2Presign, r2Size } from "@/lib/storage/r2"
import { checkJob, denied, recorderToken, RECORDER_HLS_PREFIX, RECORDER_POSTER_KEY, RECORDER_VIDEO_KEY } from "@/lib/recorder/server"

export const dynamic = "force-dynamic"

/*
  POST /api/recorder/sign { job, op, ... }: storage links for this recorder's running job only (migration 236). Keys are fixed by the job:
  the recording archive/<media>.mp4 (multipart: start, part links, complete, abort), its poster archive/<media>.jpg, and the live HLS
  files live/<job>/<name>. Links last 30 minutes; a link can be used more than once until then (the HLS playlist is rewritten in place).
*/
export async function POST(request: Request) {
  const token = recorderToken(request)
  if (!token) return denied()
  if (!r2Config()) return NextResponse.json({ ok: false, reason: "storage_not_configured" }, { status: 503 })
  const body = (await request.json().catch(() => ({}))) as {
    job?: string; op?: string; names?: string[]; upload_id?: string; parts?: Array<number | { n: number; etag: string }>
  }
  const j = await checkJob(token, body.job)
  if (!j) return denied("not_yours")
  const video = RECORDER_VIDEO_KEY(j.media_id)
  const ttl = 30 * 60

  switch (body.op) {
    case "hls": {
      if (j.kind !== "broadcast") return NextResponse.json({ ok: false, reason: "no_hls_for_this_job" }, { status: 400 })
      const names = (body.names ?? []).filter((n) => typeof n === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(n)).slice(0, 200)
      const urls = Object.fromEntries(names.map((n) => [n, r2Presign("PUT", `${RECORDER_HLS_PREFIX(j.id)}${n}`, ttl)]))
      return NextResponse.json({ ok: true, urls })
    }
    case "poster":
      return NextResponse.json({ ok: true, url: r2Presign("PUT", RECORDER_POSTER_KEY(j.media_id), ttl) })
    case "upload_start":
      return NextResponse.json({ ok: true, upload_id: await r2MultipartStart(video, "video/mp4"), key: video })
    case "upload_part": {
      if (!body.upload_id) return NextResponse.json({ ok: false, reason: "upload_id_required" }, { status: 400 })
      const nums = (body.parts ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 10000).slice(0, 100)
      const urls = Object.fromEntries(nums.map((n) => [String(n), r2Presign("PUT", video, ttl, { partNumber: String(n), uploadId: body.upload_id! })]))
      return NextResponse.json({ ok: true, urls })
    }
    case "upload_complete": {
      if (!body.upload_id) return NextResponse.json({ ok: false, reason: "upload_id_required" }, { status: 400 })
      const parts = (body.parts ?? []).filter((p): p is { n: number; etag: string } => typeof p === "object" && p !== null && Number.isInteger(p.n) && typeof p.etag === "string")
      if (!parts.length) return NextResponse.json({ ok: false, reason: "no_parts" }, { status: 400 })
      await r2MultipartComplete(video, body.upload_id, parts)
      return NextResponse.json({ ok: true, key: video, bytes: await r2Size(video) })
    }
    case "upload_abort":
      if (body.upload_id) await r2MultipartAbort(video, body.upload_id)
      return NextResponse.json({ ok: true })
    default:
      return NextResponse.json({ ok: false, reason: "unknown_op" }, { status: 400 })
  }
}
