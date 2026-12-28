import { NextResponse } from "next/server"
import { WebhookReceiver } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  POST /api/livekit/webhook (migration 230). LiveKit Cloud calls this for every participant joining/leaving, room ending and
  recording (egress) starting/ending, signed with our API key (checked with WebhookReceiver; anything unsigned is refused).
  Each event is handed to public.livekit_usage_record, which is idempotent on the event id and keeps the usage meter
  (/dashboard/admin/media-usage). Set the URL once in LiveKit Cloud: Settings -> Webhooks -> https://majhevents.com/api/livekit/webhook.
*/
const ns = (v: unknown) => {
  const n = typeof v === "bigint" ? Number(v / BigInt(1_000_000)) : typeof v === "number" ? v / 1_000_000 : typeof v === "string" ? Number(BigInt(v) / BigInt(1_000_000)) : 0
  return n > 0 ? new Date(n).toISOString() : null
}
const secs = (v: unknown) => {
  const n = typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0
  return n > 0 ? new Date(n * 1000).toISOString() : null
}

export async function POST(request: Request) {
  const key = process.env.LIVEKIT_API_KEY, secret = process.env.LIVEKIT_API_SECRET
  if (!key || !secret) return NextResponse.json({ error: "LiveKit keys missing" }, { status: 503 })
  const body = await request.text()
  let event
  try {
    event = await new WebhookReceiver(key, secret).receive(body, request.headers.get("authorization") ?? undefined)
  } catch {
    return NextResponse.json({ error: "Bad signature" }, { status: 401 })
  }
  const eg = event.egressInfo
  const payload = {
    id: event.id,
    event: event.event,
    at: secs(event.createdAt) ?? new Date().toISOString(),
    room: event.room?.name ?? eg?.roomName ?? null,
    identity: event.participant?.identity ?? null,
    egress_id: eg?.egressId ?? null,
    started_at: eg ? ns(eg.startedAt) : null,
    ended_at: eg ? ns(eg.endedAt) : null,
    status: eg ? String(eg.status) : null,
  }
  const { error } = await createAdminClient().rpc("livekit_usage_record", { p_event: payload })
  if (error) {
    console.error("[livekit-webhook]", error.message)
    return NextResponse.json({ error: "Not recorded" }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
