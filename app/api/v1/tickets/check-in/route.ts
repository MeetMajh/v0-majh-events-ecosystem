import { NextRequest } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { validateApiKey } from "@/lib/middleware/api-auth"
import { checkRateLimit } from "@/lib/middleware/rate-limit"
import { apiError, apiSuccess } from "@/lib/middleware/api-response"

/*
  Developer API check-in. Every scan goes through public.event_scan as the key's creator (migration 193), so the pass rules
  (day, zone, re-entry, waiver, minimum age) and the staff check apply exactly as at the gate. "performed_by" is no longer
  accepted from the caller: the scan is recorded as the key's creator.
  Body: { ticket_id | qr_code | ticket_number, zone?, gate? (or location), action?: "in" | "out", client_ref? }.
*/
async function scanOne(supabase: SupabaseClient, b: { ticket_id?: string; qr_code?: string; ticket_number?: string; zone?: string; gate?: string; location?: string; action?: string; client_ref?: string }) {
  let eventId: string | null = null
  let code = b.qr_code || b.ticket_number || null
  if (b.ticket_id) {
    const { data: t } = await supabase.from("tickets").select("event_id, ticket_number").eq("id", b.ticket_id).maybeSingle()
    if (!t) return { ok: false, result: "unknown", message: "No ticket with that id in your business." }
    eventId = t.event_id
    code = t.ticket_number
  } else if (code) {
    const { data: t } = await supabase.from("tickets").select("event_id").or(`qr_code.eq.${code},ticket_number.eq.${code.toUpperCase()}`).maybeSingle()
    if (!t) return { ok: false, result: "unknown", message: "No ticket with that code in your business." }
    eventId = t.event_id
  }
  if (!eventId || !code) return { ok: false, result: "bad_request", message: "ticket_id, qr_code or ticket_number is required" }
  const { data, error } = await supabase.rpc("event_scan", {
    p_event: eventId, p_code: code, p_gate: b.gate ?? b.location ?? "api", p_zone: b.zone ?? "general",
    p_action: b.action === "out" ? "out" : "in", p_device: "api", p_client_ref: b.client_ref ?? null, p_scanned_at: null,
  })
  if (error) return { ok: false, result: "error", message: error.message }
  return data as { ok: boolean; result: string; message?: string }
}

export async function POST(req: NextRequest) {
  try {
    const authResult = await validateApiKey(req)
    if (!authResult.valid) return apiError("authentication_error", authResult.error || "Invalid API key")
    if (!authResult.scopes?.includes("write")) return apiError("authorization_error", "API key does not have write permission", { code: "permission_denied" })
    const rateLimitResult = await checkRateLimit(authResult.api_key_id, 120)
    if (!rateLimitResult.allowed) return apiError("rate_limit_exceeded", "Rate limit exceeded")
    const body = await req.json().catch(() => ({}))
    if (/[,()]/.test(String(body.qr_code ?? body.ticket_number ?? ""))) return apiError("invalid_request", "Invalid code")
    const result = await scanOne(authResult.db!, body)
    if (!result.ok) return apiError("invalid_request", result.message || "Check-in refused", { code: "check_in_refused", details: result })
    return apiSuccess(result)
  } catch (error) {
    console.error("[API] Ticket Check-in error:", error)
    return apiError("internal_error", "An unexpected error occurred")
  }
}

// Bulk check-in (up to 100 ticket ids)
export async function PUT(req: NextRequest) {
  try {
    const authResult = await validateApiKey(req)
    if (!authResult.valid) return apiError("authentication_error", authResult.error || "Invalid API key")
    if (!authResult.scopes?.includes("write")) return apiError("authorization_error", "API key does not have write permission", { code: "permission_denied" })
    const body = await req.json().catch(() => ({}))
    const { ticket_ids, location, zone } = body as { ticket_ids?: string[]; location?: string; zone?: string }
    if (!Array.isArray(ticket_ids) || ticket_ids.length === 0) return apiError("invalid_request", "ticket_ids array is required")
    if (ticket_ids.length > 100) return apiError("invalid_request", "Maximum 100 tickets per batch")
    const results = []
    for (const ticketId of ticket_ids) results.push({ ticket_id: ticketId, ...(await scanOne(authResult.db!, { ticket_id: ticketId, location, zone })) })
    const successful = results.filter((r) => r.ok)
    return apiSuccess({ total: ticket_ids.length, successful: successful.length, failed: results.length - successful.length, results })
  } catch (error) {
    console.error("[API] Bulk Check-in error:", error)
    return apiError("internal_error", "An unexpected error occurred")
  }
}
