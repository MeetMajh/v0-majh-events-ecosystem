import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { fillMissingVideoLengths, settleStuckUploads } from "@/lib/streaming/repair-recordings"
import { r2SelfTest } from "@/lib/storage/r2"
import { runArchiveSweep } from "@/lib/media/archive"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/*
  Platform admins.
  POST { action: "fill_lengths" }: ask Mux now for the length of stored videos MAJH has none for and settle uploads stuck at
    "processing" whose Mux webhook never came (the 10-minute cron does both).
  POST { action: "r2_check" }: write, read back, sign and delete a tiny file in the R2 archive bucket (proves the keys work).
  POST { action: "archive_now" }: run the archive sweep now (the hourly cron does the same; nothing happens while the
    "Video archive" switch is off). The report itself is public.media_storage_report(), read by /dashboard/media/storage.
*/
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: admin } = await supabase.rpc("is_platform_admin")
  if (admin !== true) return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  const body = await request.json().catch(() => ({}))
  if (body?.action === "r2_check") return NextResponse.json(await r2SelfTest())
  if (body?.action === "archive_now") {
    try {
      return NextResponse.json(await runArchiveSweep(200_000))
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
    }
  }
  if (body?.action !== "fill_lengths") return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  const uploads = await settleStuckUploads()
  return NextResponse.json({ ...(await fillMissingVideoLengths(100)), uploads })
}
