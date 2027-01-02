import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { createAdminClient } from "@/lib/supabase/server"
import { shopifyConfigured, syncShop } from "@/lib/shopify"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/** Every 15 minutes (vercel.json): reads each connected Shopify shop whose last read is older than shopify_sync_minutes (migration 264). */
export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError
  if (!shopifyConfigured()) return NextResponse.json({ skipped: "shopify_not_configured" })
  const admin = createAdminClient()
  const { data } = await admin.rpc("shopify_sync_due")
  const due = (data as string[] | null) ?? []
  const started = Date.now(); const results: unknown[] = []
  for (const id of due) {
    if (Date.now() - started > 240_000) break   // the rest go next run
    try { results.push(await syncShop(id)) } catch (err) {
      const message = err instanceof Error ? err.message : "unknown"
      if (!(err as { reconnect?: boolean }).reconnect) await admin.rpc("shopify_tokens_saved", { p_integration: id, p_access: null, p_refresh: null, p_expires: null,
        p_refresh_expires: null, p_error: `Sync failed: ${message}` })
      results.push({ integration: id, error: message })
    }
  }
  return NextResponse.json({ due: due.length, results })
}
