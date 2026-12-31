import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { squareRevokeMerchant } from "@/lib/square-connect"

export const dynamic = "force-dynamic"

/* POST /api/stores/square/disconnect {store} (migration 253): the store stops taking cards through its Square account; MAJH's access is revoked in Square too. */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 })
  const b = (await request.json().catch(() => ({}))) as { store?: string }
  const { data } = await supabase.rpc("square_connect_disconnect", { p_store: b.store ?? null })
  const r = data as { ok: boolean; reason?: string; merchant?: string } | null
  if (!r?.ok) return NextResponse.json({ ok: false, reason: r?.reason ?? "error" }, { status: 400 })
  if (r.merchant) await squareRevokeMerchant(r.merchant).catch((err) => console.error("[square disconnect] revoke", err))
  return NextResponse.json({ ok: true })
}
