import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { r2Config, r2Delete, r2SignedPutUrl, r2Size } from "@/lib/storage/r2"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/products/<id>/file (migration 228). Store managers attach the file a digital product delivers.
  { action: "start", name, bytes, type } -> store_product_file_begin (the manager's own session decides) -> a 15-minute link the browser
  PUTs the file to, straight into MAJH's private R2 bucket. { action: "finish", key, name, bytes, type } -> the size in the bucket must
  match -> store_product_file_set; the product's previous file is deleted.
*/
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await request.json().catch(() => ({})) as { action?: string; key?: string; name?: string; bytes?: number; type?: string }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  if (!r2Config()) return NextResponse.json({ ok: false, reason: "File storage isn't set up yet." }, { status: 503 })

  if (body.action === "start") {
    const { data, error } = await supabase.rpc("store_product_file_begin", { p_product: id, p_name: body.name ?? "", p_bytes: Math.trunc(Number(body.bytes)), p_type: body.type ?? null })
    if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
    const r = data as { ok: boolean; reason?: string; key?: string; name?: string; type?: string; max_bytes?: number }
    if (!r?.ok) return NextResponse.json(r, { status: 400 })
    return NextResponse.json({ ...r, url: r2SignedPutUrl(r.key!) })
  }
  if (body.action === "finish") {
    if (!body.key) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
    const size = await r2Size(body.key).catch(() => null)
    if (size == null) return NextResponse.json({ ok: false, reason: "The file didn't reach storage. Try the upload again." }, { status: 400 })
    if (size !== Math.trunc(Number(body.bytes))) {
      await r2Delete(body.key).catch(() => undefined)
      return NextResponse.json({ ok: false, reason: "The upload was incomplete. Try again." }, { status: 400 })
    }
    const { data, error } = await supabase.rpc("store_product_file_set", { p_product: id, p_key: body.key, p_name: body.name ?? "file", p_bytes: size, p_type: body.type ?? null })
    if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
    const r = data as { ok: boolean; reason?: string; previous_key?: string | null }
    if (!r?.ok) { await r2Delete(body.key).catch(() => undefined); return NextResponse.json(r, { status: 400 }) }
    if (r.previous_key && r.previous_key !== body.key) await r2Delete(r.previous_key).catch(() => undefined)
    return NextResponse.json({ ok: true, bytes: size })
  }
  return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
}
