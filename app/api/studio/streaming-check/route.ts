import { NextResponse } from "next/server"
import { EgressClient, RoomServiceClient } from "livekit-server-sdk"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { deleteMuxLiveStream, mux } from "@/lib/mux"
import { publishStreamReplay } from "@/lib/media/library"

export const dynamic = "force-dynamic"

/*
  Platform admins only. The whole streaming setup, checked from the server:

    GET   LiveKit (browser studio): address format, reachable, key/secret from the same project.
          Mux (OBS): API token works, webhook secret set, and every OBS stream's Mux live stream:
          does it still exist, is it idle/active, does it have a replay.
    GET   ?egress=<egress id>: LiveKit's own record of a recording (status, error, what reached each output).
    GET   ?room=<LiveKit room>: who is in that room right now and what each one sends (track source, size, muted),
          e.g. to see whether a phone's screen (`<user>#screen`) is really arriving in a Studio stream.
    POST  { action: "repair_replays" } fills in missing replays for ended OBS streams and Studio recordings from Mux.

  Reports host names, key prefixes and ids only; never a secret or a stream key.
*/

async function requireAdmin() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("is_platform_admin")
  return data === true
}

function withTimeout<T>(p: Promise<T>, ms = 8000): Promise<T> {
  return Promise.race([p, new Promise<never>((_, r) => setTimeout(() => r(new Error(`timed out after ${ms / 1000}s`)), ms))])
}

async function checkLiveKit() {
  const rawUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? ""
  const key = (process.env.LIVEKIT_API_KEY ?? "").trim()
  const secret = (process.env.LIVEKIT_API_SECRET ?? "").trim()
  const problems: string[] = []
  let host: string | null = null
  let reachable: boolean | null = null
  let keysMatch: boolean | null = null
  let detail: string | null = null
  try {
    const u = new URL(rawUrl.trim())
    host = u.host
    if (u.protocol !== "wss:") problems.push(`NEXT_PUBLIC_LIVEKIT_URL should start with wss:// (it starts with ${u.protocol}//)`)
    if (u.pathname && u.pathname !== "/") problems.push(`NEXT_PUBLIC_LIVEKIT_URL should have nothing after the host (found "${u.pathname}")`)
    if (rawUrl !== rawUrl.trim()) problems.push("NEXT_PUBLIC_LIVEKIT_URL has spaces or a line break around it")
  } catch {
    problems.push(rawUrl ? "NEXT_PUBLIC_LIVEKIT_URL is not a valid address" : "NEXT_PUBLIC_LIVEKIT_URL is not set")
  }
  if (!key) problems.push("LIVEKIT_API_KEY is not set")
  if (!secret) problems.push("LIVEKIT_API_SECRET is not set")
  if (host && key && secret) {
    try {
      const rooms = await withTimeout(new RoomServiceClient(`https://${host}`, key, secret).listRooms())
      reachable = true
      keysMatch = true
      detail = `${rooms.length} room(s) open now`
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      detail = msg
      if (/401|unauthori|invalid.*(key|token)|signature/i.test(msg)) {
        reachable = true
        keysMatch = false
        problems.push("The address answers, but the API key and secret are not from this LiveKit project")
      } else {
        reachable = false
        problems.push(`Could not reach LiveKit at ${host}: ${msg}`)
      }
    }
  }
  return { ok: problems.length === 0, host, key_starts_with: key ? key.slice(0, 4) : null, reachable, keys_match: keysMatch, detail, problems }
}

async function checkMux() {
  const problems: string[] = []
  const hasToken = !!process.env.MUX_TOKEN_ID && !!process.env.MUX_TOKEN_SECRET
  const webhookSecret = !!process.env.MUX_WEBHOOK_SECRET
  if (!hasToken) problems.push("MUX_TOKEN_ID / MUX_TOKEN_SECRET are not set")
  if (!webhookSecret) problems.push("MUX_WEBHOOK_SECRET is not set: in production the webhook refuses every event, so OBS streams never show as live")

  let tokenWorks: boolean | null = null
  const streams: Array<Record<string, unknown>> = []
  if (hasToken) {
    try {
      await withTimeout(mux.video.liveStreams.list({ limit: 1 }))
      tokenWorks = true
    } catch (err) {
      tokenWorks = false
      problems.push(`The Mux token was refused: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (tokenWorks) {
    const { data: rows } = await createAdminClient()
      .from("user_streams")
      .select("id, title, status, mux_stream_id, mux_vod_playback_id, created_at")
      .not("mux_stream_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(25)
    for (const r of rows ?? []) {
      try {
        const ls = await withTimeout(mux.video.liveStreams.retrieve(r.mux_stream_id as string))
        streams.push({
          stream_id: r.id,
          title: r.title,
          our_status: r.status,
          mux_status: ls.status,
          exists_in_mux: true,
          key_still_valid: true,
          replay_saved: !!r.mux_vod_playback_id,
          replays_in_mux: ls.recent_asset_ids?.length ?? 0,
          created_at: r.created_at,
        })
      } catch (err) {
        const gone = /404|not found/i.test(err instanceof Error ? err.message : String(err))
        streams.push({ stream_id: r.id, title: r.title, our_status: r.status, exists_in_mux: !gone, key_still_valid: !gone, error: gone ? null : String(err) })
      }
    }
  }
  return { ok: problems.length === 0, token_works: tokenWorks, webhook_secret_set: webhookSecret, streams, problems }
}

export async function GET(request: Request) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  const params = new URL(request.url).searchParams
  const room = params.get("room")
  const egress = params.get("egress")
  if (egress) {
    const host = (() => { try { return new URL((process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "").trim()).host } catch { return "" } })()
    try {
      const list = await withTimeout(new EgressClient(`https://${host}`, (process.env.LIVEKIT_API_KEY ?? "").trim(), (process.env.LIVEKIT_API_SECRET ?? "").trim()).listEgress({ egressId: egress }))
      return NextResponse.json({
        egress: list.map((e) => ({ id: e.egressId, status: e.status, error: e.error, errorCode: e.errorCode, room: e.roomName,
          startedAt: Number(e.startedAt), endedAt: Number(e.endedAt),
          streams: e.streamResults?.map((r) => ({ status: r.status, error: r.error, duration: Number(r.duration) })) })),
      })
    } catch (err) {
      return NextResponse.json({ egress, error: err instanceof Error ? err.message : String(err) }, { status: 502 })
    }
  }
  if (room) {
    const host = (() => { try { return new URL((process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "").trim()).host } catch { return "" } })()
    const key = (process.env.LIVEKIT_API_KEY ?? "").trim()
    const secret = (process.env.LIVEKIT_API_SECRET ?? "").trim()
    if (!host || !key || !secret) return NextResponse.json({ error: "LiveKit is not configured" }, { status: 503 })
    try {
      const people = await withTimeout(new RoomServiceClient(`https://${host}`, key, secret).listParticipants(room))
      return NextResponse.json({
        room,
        participants: people.map((p) => ({
          identity: p.identity,
          joinedAt: Number(p.joinedAt),
          canPublish: p.permission?.canPublish ?? null,
          hidden: p.permission?.hidden ?? null,
          tracks: p.tracks.map((t) => ({ source: t.source, type: t.type, muted: t.muted, width: t.width, height: t.height, simulcast: t.simulcast, mime: t.mimeType })),
        })),
      })
    } catch (err) {
      return NextResponse.json({ room, error: err instanceof Error ? err.message : String(err) }, { status: 502 })
    }
  }
  const [livekit, muxStatus] = await Promise.all([checkLiveKit(), checkMux()])
  return NextResponse.json({ ok: livekit.ok && muxStatus.ok, livekit, mux: muxStatus })
}

export async function POST(request: Request) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  const body = await request.json().catch(() => ({}))
  if (body?.action !== "repair_replays") return NextResponse.json({ error: "Unknown action" }, { status: 400 })

  const admin = createAdminClient()
  const { data: rows } = await admin
    .from("user_streams")
    .select("id, mux_stream_id")
    .eq("status", "ended")
    .is("mux_vod_playback_id", null)
    .not("mux_stream_id", "is", null)
    .limit(25)
  const repaired: string[] = []
  const skipped: Array<{ id: string; reason: string }> = []
  for (const r of rows ?? []) {
    try {
      const ls = await withTimeout(mux.video.liveStreams.retrieve(r.mux_stream_id as string))
      const assetId = ls.recent_asset_ids?.[ls.recent_asset_ids.length - 1]
      if (!assetId) {
        skipped.push({ id: r.id, reason: "Mux has no recording for this stream" })
        continue
      }
      const asset = await withTimeout(mux.video.assets.retrieve(assetId))
      const pb = asset.playback_ids?.find((p) => p.policy === "public")?.id ?? asset.playback_ids?.[0]?.id
      if (!pb) {
        skipped.push({ id: r.id, reason: "the recording has no public playback ID" })
        continue
      }
      await admin
        .from("user_streams")
        .update({
          mux_asset_id: assetId,
          mux_vod_playback_id: pb,
          playback_url: `https://stream.mux.com/${pb}.m3u8`,
          thumbnail_url: `https://image.mux.com/${pb}/thumbnail.jpg`,
          updated_at: new Date().toISOString(),
        })
        .eq("id", r.id)
      repaired.push(r.id)
    } catch (err) {
      skipped.push({ id: r.id, reason: err instanceof Error ? err.message : String(err) })
    }
  }

  // Studio recordings (LiveKit egress -> a one-off Mux stream) whose "asset ready" webhook never arrived
  const { data: studios } = await admin
    .from("stream_sessions")
    .select("id, mux_stream_id")
    .eq("status", "ended")
    .in("recording_status", ["recording", "processing", "starting"])
    .is("mux_vod_playback_id", null)
    .not("mux_stream_id", "is", null)
    .limit(25)
  for (const r of studios ?? []) {
    try {
      const ls = await withTimeout(mux.video.liveStreams.retrieve(r.mux_stream_id as string))
      const assetId = ls.recent_asset_ids?.[ls.recent_asset_ids.length - 1]
      if (!assetId) {
        await admin.from("stream_sessions").update({ recording_status: "failed", recording_note: "Mux received no video for this recording", updated_at: new Date().toISOString() }).eq("id", r.id)
        skipped.push({ id: r.id, reason: "studio: Mux received no video" })
        continue
      }
      const asset = await withTimeout(mux.video.assets.retrieve(assetId))
      const pb = asset.playback_ids?.find((p) => p.policy === "public")?.id ?? asset.playback_ids?.[0]?.id
      if (asset.status !== "ready" || !pb) {
        skipped.push({ id: r.id, reason: `studio: recording is ${asset.status}` })
        continue
      }
      await admin.from("stream_sessions").update({
        mux_asset_id: assetId, mux_vod_playback_id: pb, thumbnail_url: `https://image.mux.com/${pb}/thumbnail.jpg`,
        recording_status: "ready", recording_note: null, updated_at: new Date().toISOString(),
      }).eq("id", r.id)
      await deleteMuxLiveStream(r.mux_stream_id as string).catch(() => undefined)
      await publishStreamReplay("studio", r.id)
      repaired.push(r.id)
    } catch (err) {
      skipped.push({ id: r.id, reason: `studio: ${err instanceof Error ? err.message : String(err)}` })
    }
  }
  return NextResponse.json({ repaired, skipped })
}
