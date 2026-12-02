import { NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireAdmin } from "@/lib/auth/require-admin"
import { CONTEXT_SCOPES, getPlatformContext, type ContextScope } from "@/lib/ai/context"

/*
  The Architect page's database snapshot. The reads now live in
  lib/ai/context.ts, shared with Ralph's get_platform_context tool.

  This endpoint is admin-only and counts with the service role, because its
  job is a whole-database snapshot for the platform owner. Ralph's tool
  counts with the caller's session instead. A table that cannot be counted
  appears in `countErrors`, never as -1 in `counts`.
*/

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Supabase env vars not configured")
  return createClient(url, key)
}

export async function POST(req: Request) {
  const auth = await requireAdmin()
  if ("error" in auth) return auth.error

  try {
    const body = await req.json().catch(() => ({}))
    const scope = (Array.isArray(body?.scope) ? body.scope : []).filter((s: unknown): s is ContextScope =>
      CONTEXT_SCOPES.includes(s as ContextScope),
    )
    const result = await getPlatformContext(scope, {
      rowsClient: getSupabaseAdmin(),
      countsVisibleTo: "service_role",
    })
    return NextResponse.json(result)
  } catch (err: any) {
    console.error("[/api/ai/context] error:", err)
    return NextResponse.json({ error: err?.message ?? "Context fetch failed" }, { status: 500 })
  }
}
