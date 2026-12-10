import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { isStreamKind, isUuid } from "@/lib/streaming/kinds"

/*
  GET  /api/watch/<kind>/<id>/like   -> { stats, liked }   counts for the stream, and whether you like it
  POST /api/watch/<kind>/<id>/like   { like: boolean }     like or unlike (sign-in required)

  Likes are stored one per signed-in user per stream (public.stream_likes, migration 134); the count
  lives in public.stream_stats and is pushed to every open page through Realtime.
*/
type Params = { params: Promise<{ kind: string; id: string }> }

export async function GET(_request: NextRequest, { params }: Params) {
  const { kind, id } = await params
  if (!isStreamKind(kind) || !isUuid(id)) {
    return NextResponse.json({ error: "Unknown stream" }, { status: 404 })
  }
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const { data, error } = await createAdminClient().rpc("stream_engagement", {
    p_kind: kind,
    p_stream: id,
    p_user: user?.id ?? null,
  })
  if (error) {
    console.error("[watch/like] engagement failed", error)
    return NextResponse.json({ error: "Could not load counts" }, { status: 500 })
  }
  return NextResponse.json({ ...(data as object), signedIn: !!user }, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(request: NextRequest, { params }: Params) {
  const { kind, id } = await params
  if (!isStreamKind(kind) || !isUuid(id)) {
    return NextResponse.json({ error: "Unknown stream" }, { status: 404 })
  }
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: "Sign in to like streams" }, { status: 401 })
  }
  let like = true
  try {
    const body = await request.json()
    like = body?.like !== false
  } catch {
    /* default: like */
  }
  const { data, error } = await createAdminClient().rpc("stream_like", {
    p_kind: kind,
    p_stream: id,
    p_user: user.id,
    p_like: like,
  })
  if (error) {
    console.error("[watch/like] like failed", error)
    return NextResponse.json({ error: "Could not save your like" }, { status: 500 })
  }
  const result = data as { ok: boolean; reason?: string }
  if (!result.ok) return NextResponse.json(result, { status: 404 })
  return NextResponse.json(result)
}
