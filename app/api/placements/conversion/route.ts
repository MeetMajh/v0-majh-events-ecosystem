import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  POST /api/placements/conversion (migration 249): a sponsor's own server reports a sale that a MAJH placement brought.
  Authorization: Bearer <conversion key from the sponsor's page on MAJH> (only its sha256 is stored).
  Body: { "majh_ref": "<the 7-letter code /go added to the link>", "order_ref": "<the sponsor's own order number>", "value_cents": 4599 }
  Each order_ref counts once. Reporting only: nothing here is money, a wallet or points.
*/
const REASON: Record<string, [number, string]> = {
  bad_key: [401, "That conversion key isn't valid. Make a new one on your sponsor page."],
  order_ref_required: [400, "Send order_ref (your own order number, up to 120 characters)."],
  bad_value: [400, "value_cents must be a whole number of cents, 0 or more."],
  unknown_code: [404, "No placement of yours uses that majh_ref."],
  outside_window: [422, "That placement ended too long ago to report sales for it."],
}

export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? ""
  const key = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : ""
  if (!/^mconv_[0-9a-f]{48}$/.test(key)) return NextResponse.json({ ok: false, error: REASON.bad_key[1] }, { status: 401 })
  const b = (await request.json().catch(() => null)) as { majh_ref?: unknown; order_ref?: unknown; value_cents?: unknown } | null
  if (!b) return NextResponse.json({ ok: false, error: "Send JSON." }, { status: 400 })
  const value = b.value_cents === undefined ? 0 : Number(b.value_cents)
  if (!Number.isInteger(value)) return NextResponse.json({ ok: false, error: REASON.bad_value[1] }, { status: 400 })
  const { data, error } = await createAdminClient().rpc("placement_conversion_record", {
    p_key: key, p_code: String(b.majh_ref ?? ""), p_ref: String(b.order_ref ?? ""), p_value_cents: value,
  })
  if (error) return NextResponse.json({ ok: false, error: "MAJH couldn't record that. Try again." }, { status: 500 })
  const r = data as { ok: boolean; reason?: string; duplicate?: boolean }
  if (!r.ok) { const [status, msg] = REASON[r.reason ?? ""] ?? [400, "MAJH couldn't record that."]; return NextResponse.json({ ok: false, error: msg }, { status }) }
  return NextResponse.json({ ok: true, duplicate: !!r.duplicate })
}
