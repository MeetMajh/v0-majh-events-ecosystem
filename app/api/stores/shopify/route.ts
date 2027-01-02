import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { syncShop } from "@/lib/shopify"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/*
  POST /api/stores/shopify {store, action: "sync" | "disconnect"} (migration 264). The person's own session decides (shopify_sync_request:
  store managers; shopify_disconnect: the owner who runs the business); only then does the server read the shop with its stored token.
*/
export async function POST(request: Request) {
  const { store, action } = (await request.json().catch(() => ({}))) as { store?: string; action?: string }
  if (!store || !/^[0-9a-f-]{36}$/.test(store)) return NextResponse.json({ ok: false, reason: "bad_store" }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  if (action === "disconnect") {
    const { data } = await supabase.rpc("shopify_disconnect", { p_store: store })
    return NextResponse.json(data ?? { ok: false })
  }
  if (action !== "sync") return NextResponse.json({ ok: false, reason: "bad_action" }, { status: 400 })
  const { data } = await supabase.rpc("shopify_sync_request", { p_store: store })
  const r = data as { ok: boolean; reason?: string; integration?: string } | null
  if (!r?.ok || !r.integration) return NextResponse.json(r ?? { ok: false })
  try {
    const report = await syncShop(r.integration)
    return NextResponse.json({ ok: true, report })
  } catch (err) {
    await createAdminClient().rpc("shopify_tokens_saved", { p_integration: r.integration, p_access: null, p_refresh: null, p_expires: null,
      p_refresh_expires: null, p_error: `Sync failed: ${err instanceof Error ? err.message : "unknown"}` })
    return NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : "sync_failed" })
  }
}
