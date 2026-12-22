import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { posterKey } from "@/lib/media/archive"
import { r2SignedUrl } from "@/lib/storage/r2"

export const dynamic = "force-dynamic"

/** The poster frame of an archived video, kept in R2 beside it (migration 191); same visibility as the video. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: m } = await supabase.from("player_media").select("id, storage_tier").eq("id", id).maybeSingle()
  if (!m || m.storage_tier !== "archived") return NextResponse.json({ error: "No picture for this video." }, { status: 404 })
  return NextResponse.redirect(r2SignedUrl(posterKey(id), 24 * 3600), { status: 302, headers: { "cache-control": "private, max-age=3600" } })
}
