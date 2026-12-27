import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { squareCheck, squareConfigured } from "@/lib/square"

export const dynamic = "force-dynamic"

/** GET: platform owners check that MAJH's Square keys work and point at a location that takes cards (migration 225). Never returns a key. */
export async function GET() {
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response
  if (!squareConfigured()) return NextResponse.json({ ok: false, reason: "SQUARE_ACCESS_TOKEN or SQUARE_LOCATION_ID is missing in Vercel" })
  try {
    return NextResponse.json({ ok: true, application_id_set: !!process.env.SQUARE_APPLICATION_ID, ...(await squareCheck()) })
  } catch (err) {
    return NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : "Square error" }, { status: 502 })
  }
}
