import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { startProduction, stopProduction } from "@/lib/streaming/production"

/* Go live / end the tournament production (organizers and TOs only: can_manage_tournament). */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "Sign in first." }, { status: 401 })
  const { tournamentId, action } = (await request.json().catch(() => ({}))) as { tournamentId?: string; action?: string }
  if (!tournamentId || !["start", "stop"].includes(action ?? "")) return NextResponse.json({ ok: false, reason: "tournamentId and action (start|stop) required" }, { status: 400 })
  const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: tournamentId })
  if (can !== true) return NextResponse.json({ ok: false, reason: "Only this tournament's organizer or TOs can run its broadcast." }, { status: 403 })
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(request.url).origin
  const result = action === "start" ? await startProduction(tournamentId, user.id, origin) : await stopProduction(tournamentId)
  return NextResponse.json(result, { status: result.ok ? 200 : 409 })
}
