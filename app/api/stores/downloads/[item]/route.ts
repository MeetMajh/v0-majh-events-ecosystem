import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { r2SignedUrl } from "@/lib/storage/r2"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  GET /api/stores/downloads/<order item> (migration 228). The buyer of a paid order downloads a digital product: store_digital_download
  (the buyer's own session) checks it is theirs, paid and under the download limit, and logs it; the browser then gets a short-lived
  signed link to the private file. Anyone else, or a refunded order, is sent back to My store visits with the reason.
*/
export async function GET(_request: Request, { params }: { params: Promise<{ item: string }> }) {
  const { item } = await params
  const base = siteUrl()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${base}/auth/login?next=${encodeURIComponent("/dashboard/my-store")}`)
  const { data } = await supabase.rpc("store_digital_download", { p_item: item })
  const r = data as { ok: boolean; reason?: string; key?: string; file_name?: string; minutes?: number } | null
  if (!r?.ok || !r.key) return NextResponse.redirect(`${base}/dashboard/my-store?download=${encodeURIComponent(r?.reason ?? "not_found")}`)
  return NextResponse.redirect(r2SignedUrl(r.key, (r.minutes ?? 15) * 60, r.file_name ?? undefined))
}
