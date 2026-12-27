import { NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { squareConfigured, sweepSquareOrders } from "@/lib/square"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** Every 5 minutes (vercel.json): asks Square about MAJH store orders still waiting, for buyers who paid but never came back (migration 225). */
export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError
  if (!squareConfigured()) return NextResponse.json({ skipped: "square_not_configured" })
  try {
    return NextResponse.json(await sweepSquareOrders())
  } catch (err) {
    console.error("[square-orders]", err)
    return NextResponse.json({ error: "Sweep failed" }, { status: 500 })
  }
}
