import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"

/*
  Verify or reject a W-9. Goes through public.review_tax_form (migration 103):
  managers and above, never one's own form, a rejection needs a reason (the
  player is told it), and who/when/why are recorded on the form. The profile's
  tax_form_status is updated in the same transaction.
*/
export async function POST(req: Request) {
  // Tier: "manager". Operational authority; financial reads.
  const guard = await requireStaffRoute("manager")
  if (!guard.ok) return guard.response
  const { supabase } = guard

  const { formId, action, rejectionReason } = (await req.json().catch(() => ({}))) as {
    formId?: string
    action?: string
    rejectionReason?: string
  }

  if (!formId || !action) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
  }
  if (action !== "verify" && action !== "reject") {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  }

  const { data, error } = await supabase.rpc("review_tax_form", {
    p_form: formId,
    p_action: action,
    p_reason: rejectionReason ?? null,
  })

  if (error) {
    console.error("[Admin Tax Review] Error:", error)
    return NextResponse.json({ error: error.message }, { status: error.code === "42501" ? 403 : 400 })
  }

  const result = (data ?? {}) as { status?: string }
  return NextResponse.json({ success: true, status: result.status })
}
