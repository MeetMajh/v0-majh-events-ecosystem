import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { r2EnsureUploadCors } from "@/lib/storage/r2"

export const dynamic = "force-dynamic"

/** POST: platform owners allow uploads from majhevents.com straight to the R2 bucket (digital products, migration 228). */
export async function POST() {
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response
  try {
    return NextResponse.json(await r2EnsureUploadCors(["https://majhevents.com", "https://www.majhevents.com"]))
  } catch (err) {
    return NextResponse.json({ ok: false, detail: err instanceof Error ? err.message : "R2 error" }, { status: 502 })
  }
}
