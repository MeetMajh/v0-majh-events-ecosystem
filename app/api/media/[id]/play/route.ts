import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { r2SignedUrl } from "@/lib/storage/r2"

export const dynamic = "force-dynamic"

/**
 * Plays an archived video (migration 191). The viewer's own session reads the row, so the same rules as before apply
 * (public, unlisted by link, owner, moderators); then a 6-hour signed link to the private R2 copy. ?download=1 saves it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: m } = await supabase.from("player_media").select("id, title, storage_tier, storage_path").eq("id", id).maybeSingle()
  if (!m) return NextResponse.json({ error: "This video isn't available to you." }, { status: 404 })
  // archived videos, and MAJH Recorder replays that were made straight into R2 (migration 236)
  if (m.storage_tier === "deleted" || !m.storage_path?.startsWith("r2:") || !["archived", "hot"].includes(m.storage_tier ?? "")) {
    return NextResponse.json({ error: m.storage_tier === "deleted" ? "This video was deleted after two notices." : "This video isn't in the archive." }, { status: 410 })
  }
  const download = new URL(request.url).searchParams.get("download") === "1"
  const name = `${(m.title || "video").replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "video"}.mp4`
  return NextResponse.redirect(r2SignedUrl(m.storage_path.slice(3), 6 * 3600, download ? name : undefined), {
    status: 302,
    headers: { "cache-control": "private, max-age=300" },
  })
}
