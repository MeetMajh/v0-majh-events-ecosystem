import { NextResponse } from "next/server"
import { requireStaffRoute } from "@/lib/auth/require-staff-route"
import { r2Delete, r2EnsureUploadCors, r2SignedPutUrl, r2Size } from "@/lib/storage/r2"

export const dynamic = "force-dynamic"

/*
  Platform owners, storage uploads from the browser (digital products, migration 228):
  POST                       -> try to allow uploads from majhevents.com (needs a key that may change bucket settings)
  GET                        -> a 2-minute link to PUT a small test file under tests/
  DELETE ?key=tests/...      -> check the test file arrived (its size), then delete it
*/
export async function POST() {
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response
  try {
    return NextResponse.json(await r2EnsureUploadCors(["https://majhevents.com", "https://www.majhevents.com"]))
  } catch (err) {
    return NextResponse.json({ ok: false, detail: err instanceof Error ? err.message : "R2 error" }, { status: 502 })
  }
}

export async function GET() {
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response
  const key = `tests/upload-check-${Date.now()}.txt`
  try {
    return NextResponse.json({ ok: true, key, url: r2SignedPutUrl(key, 120) })
  } catch (err) {
    return NextResponse.json({ ok: false, detail: err instanceof Error ? err.message : "R2 error" }, { status: 502 })
  }
}

export async function DELETE(request: Request) {
  const guard = await requireStaffRoute("owner")
  if (!guard.ok) return guard.response
  const key = new URL(request.url).searchParams.get("key") ?? ""
  if (!/^tests\/upload-check-\d+\.txt$/.test(key)) return NextResponse.json({ ok: false, detail: "bad key" }, { status: 400 })
  const size = await r2Size(key).catch(() => null)
  await r2Delete(key).catch(() => undefined)
  return NextResponse.json({ ok: size != null, size })
}
