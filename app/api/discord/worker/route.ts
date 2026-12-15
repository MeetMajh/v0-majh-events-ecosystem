import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runDiscordWorker } from "@/lib/discord/gateway"

export const dynamic = "force-dynamic"
export const maxDuration = 800

/* Vercel cron, every 9 minutes; each run lasts 10 so runs overlap (lib/discord/gateway.ts). */
export async function GET(request: Request) {
  const denied = requireCronAuth(request)
  if (denied) return denied
  const result = await runDiscordWorker(600_000, new URL(request.url).origin)
  return NextResponse.json(result)
}
