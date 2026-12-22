import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runArchiveSweep } from "@/lib/media/archive"

export const dynamic = "force-dynamic"
export const maxDuration = 800

/**
 * Hourly (vercel.json): the video archive sweep (migration 191). Does nothing while the switchboard's "Video archive"
 * switch is off. Starts no new copy after 10 minutes so a long file never runs past the function limit.
 */
export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError
  try {
    return NextResponse.json(await runArchiveSweep(600_000))
  } catch (err) {
    console.error("[media-archive]", err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Sweep failed" }, { status: 500 })
  }
}
