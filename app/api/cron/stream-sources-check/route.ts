import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { checkStreamSources } from "@/lib/streaming/source-check"
import { fillMissingVideoLengths, repairStudioRecordings, settleStuckUploads, stopOrphanRecordings } from "@/lib/streaming/repair-recordings"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * Every 10 minutes (vercel.json): sets stream_sources.is_live from YouTube, Twitch and Mux, and files any Studio
 * recording whose Mux webhook never arrived (so every replay reaches the media library without anyone asking), and
 * stops recordings no live stream owns.
 */
export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError
  try {
    const sources = await checkStreamSources()
    const recordings = await repairStudioRecordings().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
    const orphans = await stopOrphanRecordings().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
    const lengths = await fillMissingVideoLengths().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
    const uploads = await settleStuckUploads().catch((err) => ({ error: err instanceof Error ? err.message : String(err) }))
    return NextResponse.json({ ...sources, recordings, orphans, lengths, uploads })
  } catch (err) {
    console.error("[stream-sources-check]", err)
    return NextResponse.json({ error: "Check failed" }, { status: 500 })
  }
}
