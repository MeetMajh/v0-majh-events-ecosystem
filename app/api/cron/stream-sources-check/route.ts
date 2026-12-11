import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { checkStreamSources } from "@/lib/streaming/source-check"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** Every 10 minutes (vercel.json): sets stream_sources.is_live from YouTube, Twitch and Mux. */
export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError
  try {
    return NextResponse.json(await checkStreamSources())
  } catch (err) {
    console.error("[stream-sources-check]", err)
    return NextResponse.json({ error: "Check failed" }, { status: 500 })
  }
}
