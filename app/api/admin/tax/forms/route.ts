import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"

/*
  W-9s awaiting review. A player's tax form is visible only to that player, so
  this reads through public.tax_forms_for_review (migration 103): a definer
  function that admits managers and above and returns the forms with their
  counts. The route's tier check is a courtesy; the function is the boundary.
*/
export async function GET(req: Request) {
  // Tier: "manager". Operational authority; financial reads.
  const guard = await requireStaffRoute("manager")
  if (!guard.ok) return guard.response
  const { supabase } = guard

  const { searchParams } = new URL(req.url)
  const status = searchParams.get("status") || "submitted"
  const year = searchParams.get("year") || "all"
  const search = searchParams.get("search") || ""

  const { data, error } = await supabase.rpc("tax_forms_for_review", {
    p_status: status,
    p_year: year === "all" ? null : Number.parseInt(year, 10),
    p_search: search || null,
  })

  if (error) {
    console.error("[Admin Tax Forms] Error:", error)
    return NextResponse.json({ error: error.message }, { status: error.code === "42501" ? 403 : 500 })
  }

  const result = (data ?? {}) as { forms?: unknown[]; counts?: Record<string, number> }
  return NextResponse.json({ forms: result.forms ?? [], counts: result.counts ?? {} })
}
