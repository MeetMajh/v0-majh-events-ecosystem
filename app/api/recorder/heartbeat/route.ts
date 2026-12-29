import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { denied, recorderToken } from "@/lib/recorder/server"

export const dynamic = "force-dynamic"

/* POST /api/recorder/heartbeat { job, state: starting|live|recording|uploading, progress } -> { ok, stop } (migration 236). */
export async function POST(request: Request) {
  const token = recorderToken(request)
  if (!token) return denied()
  const body = (await request.json().catch(() => ({}))) as { job?: string; state?: string; progress?: Record<string, unknown> }
  const { data, error } = await createAdminClient().rpc("recorder_heartbeat", {
    p_token: token, p_job: body.job ?? null, p_state: String(body.state ?? "").slice(0, 20), p_progress: body.progress ?? {},
  })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 500 })
  const r = data as { ok: boolean; reason?: string; stop?: boolean }
  return r.ok ? NextResponse.json(r) : denied(r.reason)
}
