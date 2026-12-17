import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { fillMissingVideoLengths, settleStuckUploads } from "@/lib/streaming/repair-recordings"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/*
  Platform admins. POST { action: "fill_lengths" }: ask Mux now for the length of stored videos MAJH has none for
  and settle uploads stuck at "processing" whose Mux webhook never came (the 10-minute cron does both). The report itself is public.media_storage_report(), read by /dashboard/media/storage.
*/
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: admin } = await supabase.rpc("is_platform_admin")
  if (admin !== true) return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  const body = await request.json().catch(() => ({}))
  if (body?.action !== "fill_lengths") return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  const uploads = await settleStuckUploads()
  return NextResponse.json({ ...(await fillMissingVideoLengths(100)), uploads })
}
