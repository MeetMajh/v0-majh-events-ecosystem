import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { findRecording } from "@/lib/streaming/production"

/* Ask Mux for a broadcast's replay when the webhook didn't file it (organizers and TOs). */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ status: "failed", reason: "Sign in first." }, { status: 401 })
  const { broadcastId } = (await request.json().catch(() => ({}))) as { broadcastId?: string }
  if (!broadcastId) return NextResponse.json({ status: "failed", reason: "broadcastId required" }, { status: 400 })
  const { data: b } = await createAdminClient().from("tournament_broadcasts").select("tournament_id").eq("id", broadcastId).maybeSingle()
  if (!b) return NextResponse.json({ status: "failed", reason: "Broadcast not found." }, { status: 404 })
  const { data: can } = await supabase.rpc("can_manage_tournament", { p_tournament: b.tournament_id })
  if (can !== true) return NextResponse.json({ status: "failed", reason: "Only this tournament's organizer or TOs can do this." }, { status: 403 })
  return NextResponse.json(await findRecording(broadcastId))
}
