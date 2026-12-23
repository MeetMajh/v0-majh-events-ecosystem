import { createHash } from "node:crypto"
import { NextResponse, type NextRequest } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  POST /api/placements/track  { viewer, events: [{placement_id, type: air|impression|click, surface: obs|web|embed, ms}] }
  Sponsor air time, impressions and clicks from overlays and viewer pages (migration 204). The browser's own id is never
  stored: the server hashes it with the request's address and browser into a viewer key, and placement_track (service
  role) checks each placement is live and de-duplicates per viewer and time window.
*/
const UUID = /^[0-9a-f-]{36}$/i

export async function POST(req: NextRequest) {
  let body: { viewer?: unknown; events?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, reason: "bad_json" }, { status: 400 }) }
  const viewer = typeof body.viewer === "string" ? body.viewer.slice(0, 80) : ""
  if (!viewer || !Array.isArray(body.events) || body.events.length === 0 || body.events.length > 40) {
    return NextResponse.json({ ok: false, reason: "bad_events" }, { status: 400 })
  }
  const events = (body.events as Record<string, unknown>[])
    .filter((e) => e && typeof e.placement_id === "string" && UUID.test(e.placement_id)
      && ["air", "impression", "click"].includes(String(e.type)) && ["obs", "web", "embed"].includes(String(e.surface)))
    .map((e) => ({ placement_id: e.placement_id, type: e.type, surface: e.surface, ms: Math.max(0, Math.min(30000, Number(e.ms) || 0)) }))
  if (events.length === 0) return NextResponse.json({ ok: true, recorded: 0, skipped: body.events.length })

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()
  const ua = req.headers.get("user-agent") ?? ""
  const key = createHash("sha256").update(`${viewer}|${ip}|${ua}`).digest("hex")
  let referrer: string | null = null
  try { const r = req.headers.get("referer"); referrer = r ? new URL(r).host : null } catch { referrer = null }

  const session = await createClient()
  const { data: { user } } = await session.auth.getUser()

  const admin = createAdminClient()
  const { data, error } = await admin.rpc("placement_track", {
    p_events: events, p_viewer_key: key, p_viewer_user: user?.id ?? null, p_referrer_host: referrer,
  })
  if (error) return NextResponse.json({ ok: false, reason: "server" }, { status: 500 })
  return NextResponse.json(data)
}
