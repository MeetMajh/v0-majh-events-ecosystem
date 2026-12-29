import "server-only"
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"

/*
  MAJH Recorder (migration 236): the worker on a founder's or organiser's machine talks only to these routes, with its own token
  (Authorization: Bearer mrec_...). The database checks the token (core.recorder_auth, sha256) and owns every state change; these routes
  add what needs Vercel's keys: the program page's pass, stream destinations, and short-lived storage links for one job.
*/
export const RECORDER_VIDEO_KEY = (mediaId: string) => `archive/${mediaId}.mp4`
export const RECORDER_POSTER_KEY = (mediaId: string) => `archive/${mediaId}.jpg`
export const RECORDER_HLS_PREFIX = (jobId: string) => `live/${jobId}/`

export function recorderToken(request: Request): string | null {
  const h = request.headers.get("authorization") ?? ""
  const m = /^Bearer\s+(mrec_[a-f0-9]{48})$/.exec(h.trim())
  return m ? m[1] : null
}

export const denied = (reason = "bad_token") => NextResponse.json({ ok: false, reason }, { status: reason === "bad_token" ? 401 : 403 })

export type JobCheck = { ok: boolean; reason?: string; id: string; kind: "broadcast" | "page_record"; media_id: string; tournament_id: string | null; status: string }

/** The job, if it is this recorder's running job. */
export async function checkJob(token: string, jobId: unknown): Promise<JobCheck | null> {
  if (typeof jobId !== "string" || !/^[0-9a-f-]{36}$/.test(jobId)) return null
  const { data } = await createAdminClient().rpc("recorder_job_check", { p_token: token, p_job: jobId })
  const j = data as JobCheck | null
  return j?.ok ? j : null
}
