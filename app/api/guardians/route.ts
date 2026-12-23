import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { handle, loadRows, type EngineInput } from "@/lib/guardians/engine"

export const dynamic = "force-dynamic"

/*
  POST /api/guardians: one turn with a Guardian (migration 192, deterministic; no language model).
  Body: { key, session, page, input: {type: message|pick|confirm|cancel|skill, ...} } or { key, session, thumbs: {log, value} }.
  The deployment key must match the page's origin (core.guardian_deployments.allowed_origins), so a key copied to another
  site does nothing there. Guests can ask, browse and search help; anything that touches an account asks them to sign in.
*/
export async function POST(request: Request) {
  const started = Date.now()
  const body = await request.json().catch(() => null) as {
    key?: string; session?: string; page?: string; input?: EngineInput; thumbs?: { log: number; value: number }; host?: string
  } | null
  if (!body?.key || !body.session || !/^[0-9a-f-]{36}$/i.test(body.session)) return NextResponse.json({ error: "Bad request" }, { status: 400 })
  const origin = request.headers.get("origin") ?? new URL(request.url).origin
  // A store's website frames /embed/store/<slug> (migration 198): the call comes from our own origin and names the host page,
  // which must be on that key's allowed list. Calls from any other origin are checked against their own origin.
  const own = origin === new URL(request.url).origin || /^https:\/\/(www\.)?majhevents\.com$/.test(origin)
  const checked = own && typeof body.host === "string" && /^https?:\/\/[a-z0-9.:-]+$/i.test(body.host) ? body.host : origin
  const user = await createClient()
  const { data: boot } = await user.rpc("guardian_boot", { p_key: body.key, p_origin: checked })
  const b = boot as { ok: boolean; deployment?: string } | null
  if (!b?.ok || !b.deployment) return NextResponse.json({ error: "This Guardian isn't set up for this site." }, { status: 403 })
  const admin = createAdminClient()

  if (body.thumbs) {
    const { data } = await admin.rpc("guardian_thumbs", { p_log: body.thumbs.log, p_session: body.session, p_value: body.thumbs.value })
    return NextResponse.json(data ?? { ok: false })
  }
  const input = body.input
  if (!input || !["message", "pick", "confirm", "cancel", "skill"].includes(input.type)) return NextResponse.json({ error: "Bad request" }, { status: 400 })
  if (input.type === "message" && (typeof input.text !== "string" || !input.text.trim() || input.text.length > 1000)) {
    return NextResponse.json({ error: "Messages are 1 to 1,000 characters." }, { status: 400 })
  }
  const { data: { user: me } } = await user.auth.getUser()
  const rows = await loadRows(admin, b.deployment)
  const page = typeof body.page === "string" && body.page.startsWith("/") ? body.page.slice(0, 300) : "/"
  const out = await handle({ admin, user, userId: me?.id ?? null, session: body.session, rows, page, started }, input)
  return NextResponse.json(out)
}
