import "server-only"
import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"
import { createMuxLiveStream, deleteMuxLiveStream, getMuxAsset, mux } from "@/lib/mux"
import { featureRunning, notRunningMessage } from "@/lib/switches"

/*
  In-house tournament production (migrations 166-168).

  Go live:
    1. a fresh production key (the program page's pass; the old one stops working),
    2. a Mux live stream (the site's player, low latency, and the recording),
    3. LiveKit web egress opens /overlay/program/<tournament>?key=... (the feature table's match room with
       scoreboard and overlays), films it at 1080p30 and pushes it to Mux and to every enabled destination
       (YouTube, Twitch, Kick, Facebook, custom RTMP) at once.
  The program page follows the broadcast desk live (feature / backup / slate), so switching tables never
  restarts the stream. Runs only while the switchboard runs tstream_feature_table and tstream_egress.
*/

function egressClient(): EgressClient {
  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL?.trim()
  const key = process.env.LIVEKIT_API_KEY?.trim()
  const secret = process.env.LIVEKIT_API_SECRET?.trim()
  if (!url || !key || !secret) throw new Error("LiveKit is not configured (NEXT_PUBLIC_LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET)")
  return new EgressClient(`https://${new URL(url).host}`, key, secret)
}

async function record(tournamentId: string, fields: Record<string, unknown>) {
  await createAdminClient()
    .from("tournament_productions")
    .upsert({ tournament_id: tournamentId, ...fields, updated_at: new Date().toISOString() }, { onConflict: "tournament_id" })
}

export type ProductionResult = { ok: boolean; reason?: string; playbackId?: string | null; outputs?: number; route?: "livekit" | "recorder" }

export async function startProduction(tournamentId: string, userId: string, origin: string): Promise<ProductionResult> {
  const admin = createAdminClient()
  const { data: t } = await admin.from("tournaments").select("id, tenant_id").eq("id", tournamentId).maybeSingle()
  if (!t) return { ok: false, reason: "Tournament not found." }

  const { data: current } = await admin.from("tournament_productions").select("status, egress_id").eq("tournament_id", tournamentId).maybeSingle()
  if (current?.status === "live" || current?.status === "starting") return { ok: false, reason: "This production is already on air." }

  const table = await featureRunning("tstream_feature_table", { db: admin, tenantId: t.tenant_id })
  if (!table.running) return { ok: false, reason: notRunningMessage(table) ?? "tstream_feature_table is switched off on the switchboard." }

  // MAJH Recorder first (migration 236): while one is online it renders the program page, pushes it to the destinations, gives MAJH
  // viewers the live video in the app and keeps the replay in R2. It is an extra route, never a dependency: without one, LiveKit egress.
  const { data: viaRecorder } = await admin.rpc("recorder_broadcast_start", { p_tournament: tournamentId, p_user: userId })
  const rec = viaRecorder as { ok?: boolean; outputs?: number } | null
  if (rec?.ok) return { ok: true, playbackId: null, outputs: rec.outputs ?? 0, route: "recorder" }

  const egressOn = await featureRunning("tstream_egress", { db: admin, tenantId: t.tenant_id })
  if (!egressOn.running) return { ok: false, reason: notRunningMessage(egressOn) ?? "tstream_egress is switched off on the switchboard." }

  await record(tournamentId, { status: "starting", note: null, started_by: userId, started_at: new Date().toISOString(), ended_at: null })
  try {
    const { data: key, error: keyErr } = await admin.rpc("production_key_issue", { p_tournament: tournamentId })
    if (keyErr || !key) throw new Error(keyErr?.message ?? "Could not issue a production key")

    const mux = await createMuxLiveStream()
    const { data: dests } = await admin.rpc("production_outputs", { p_tournament: tournamentId })
    const destUrls = ((dests ?? []) as { rtmp_url: string; stream_key: string }[])
      .map((d) => `${d.rtmp_url.replace(/\/$/, "")}/${d.stream_key}`)
    const urls = [`${mux.rtmpUrl}/${mux.streamKey}`, ...destUrls]

    const programUrl = `${origin}/overlay/program/${tournamentId}?key=${encodeURIComponent(String(key))}`
    const egress = await egressClient().startWebEgress(
      programUrl,
      new StreamOutput({ protocol: StreamProtocol.RTMP, urls }),
      { encodingOptions: EncodingOptionsPreset.H264_1080P_30, awaitStartSignal: false },
    )
    await admin.from("tournament_broadcasts").insert({
      tournament_id: tournamentId, mux_live_stream_id: mux.muxStreamId, live_playback_id: mux.playbackId ?? null,
      started_by: userId, outputs: urls.length,
    })
    await record(tournamentId, {
      status: "live", egress_id: egress.egressId, mux_live_stream_id: mux.muxStreamId, mux_playback_id: mux.playbackId ?? null,
      outputs: urls.length,
    })
    return { ok: true, playbackId: mux.playbackId ?? null, outputs: urls.length, route: "livekit" }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error("[production] start failed", tournamentId, err)
    await record(tournamentId, { status: "failed", note: reason.slice(0, 300) })
    return { ok: false, reason }
  }
}

export async function stopProduction(tournamentId: string): Promise<ProductionResult> {
  const admin = createAdminClient()
  const { data: p } = await admin.from("tournament_productions").select("status, egress_id, mux_live_stream_id, route").eq("tournament_id", tournamentId).maybeSingle()
  if (p?.route === "recorder") {
    // the recorder finishes its upload, then the database closes the production and files the replay
    const { data } = await admin.rpc("recorder_broadcast_stop", { p_tournament: tournamentId })
    const r = data as { ok?: boolean; reason?: string } | null
    if (r?.ok || r?.reason === "no_recorder_broadcast") {
      if (!r?.ok) await record(tournamentId, { status: "idle", ended_at: new Date().toISOString() })
      return { ok: true, route: "recorder" }
    }
    return { ok: false, reason: r?.reason ?? "Could not stop the recorder." }
  }
  if (p?.mux_live_stream_id) {
    // the recording is made by Mux once the stream goes idle; the webhook (or findRecording) files it
    await admin.from("tournament_broadcasts").update({ ended_at: new Date().toISOString(), recording_status: "processing" })
      .eq("mux_live_stream_id", p.mux_live_stream_id).is("ended_at", null)
  }
  if (!p?.egress_id) {
    await record(tournamentId, { status: "idle", ended_at: new Date().toISOString() })
    return { ok: true }
  }
  await record(tournamentId, { status: "stopping" })
  try {
    await egressClient().stopEgress(p.egress_id)
  } catch (err) {
    console.warn("[production] stop egress", tournamentId, err instanceof Error ? err.message : err)
  }
  await record(tournamentId, { status: "idle", egress_id: null, ended_at: new Date().toISOString() })
  return { ok: true }
}

/*
  The replay of one broadcast. Normally the Mux webhook (video.asset.ready) files it; this asks Mux directly,
  for a broadcast whose webhook was missed. Returns the broadcast's recording state.
*/
export async function findRecording(broadcastId: string): Promise<{ status: string; playbackId?: string | null; reason?: string }> {
  const admin = createAdminClient()
  const { data: b } = await admin.from("tournament_broadcasts").select("id, mux_live_stream_id, recording_status, vod_playback_id, ended_at").eq("id", broadcastId).maybeSingle()
  if (!b) return { status: "failed", reason: "Broadcast not found." }
  if (b.recording_status === "ready" && b.vod_playback_id) {
    await publishBroadcastMedia(b.id)
    return { status: "ready", playbackId: b.vod_playback_id }
  }
  if (!b.ended_at) return { status: "recording", reason: "Still on air: the replay is made when it ends." }
  let assetId: string | undefined
  try {
    const stream = await mux.video.liveStreams.retrieve(b.mux_live_stream_id)
    assetId = stream.recent_asset_ids?.[stream.recent_asset_ids.length - 1] ?? stream.active_asset_id ?? undefined
  } catch {
    return { status: b.recording_status, reason: "Mux doesn't know this stream any more." }
  }
  if (!assetId) return { status: "processing", reason: "Mux hasn't made the recording yet." }
  const asset = await getMuxAsset(assetId)
  if (!asset) return { status: "processing", reason: "Mux hasn't made the recording yet." }
  if (asset.status === "errored") {
    await admin.from("tournament_broadcasts").update({ recording_status: "failed", mux_asset_id: assetId, note: "Mux could not process the recording" }).eq("id", b.id)
    return { status: "failed", reason: "Mux could not process the recording." }
  }
  const playbackId = asset.playback_ids?.find((x: { policy?: string }) => x.policy === "public")?.id ?? asset.playback_ids?.[0]?.id
  if (asset.status !== "ready" || !playbackId) return { status: "processing", reason: "Mux is still processing the recording." }
  await fileRecording(b.mux_live_stream_id, assetId, playbackId, asset.duration ?? null)
  return { status: "ready", playbackId }
}

/* Called by the Mux webhook and findRecording: a recording is ready for a tournament broadcast. True if it was one. */
export async function fileRecording(liveStreamId: string, assetId: string, playbackId: string, durationSeconds: number | null): Promise<boolean> {
  const admin = createAdminClient()
  const { data } = await admin.from("tournament_broadcasts")
    .update({ recording_status: "ready", mux_asset_id: assetId, vod_playback_id: playbackId,
      duration_seconds: durationSeconds == null ? null : Math.round(durationSeconds), note: null })
    .eq("mux_live_stream_id", liveStreamId).select("id")
  if (!data?.length) return false
  await publishBroadcastMedia(data[0].id).catch((e) => console.error("[production] publish media", e))
  // the one-off Mux live stream has done its job; the recording (asset) stays
  await deleteMuxLiveStream(liveStreamId).catch(() => {})
  return true
}

/*
  A finished broadcast goes into the media library (migration 171): a public 'full_match' video tied to its
  tournament and game, owned by whoever went live, so it has views, likes, comments, shares and moderation like any
  video. Once per broadcast (tournament_broadcasts.media_id).
*/
export async function publishBroadcastMedia(broadcastId: string): Promise<string | null> {
  const admin = createAdminClient()
  const { data: b } = await admin.from("tournament_broadcasts")
    .select("id, tournament_id, started_by, started_at, vod_playback_id, duration_seconds, media_id")
    .eq("id", broadcastId).maybeSingle()
  if (!b?.vod_playback_id) return null
  if (b.media_id) return b.media_id
  const { data: t } = await admin.from("tournaments").select("name, game_id, created_by").eq("id", b.tournament_id).maybeSingle()
  const owner = b.started_by ?? t?.created_by
  if (!t || !owner) return null
  const day = new Date(b.started_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
  const { data: m, error } = await admin.from("player_media").insert({
    player_id: owner,
    title: `${t.name}: tournament broadcast (${day})`,
    description: `The full ${t.name} broadcast: feature matches, scoreboard and results, produced live on MAJH Events.`,
    media_type: "full_match",
    category: "tournament",
    source_type: "mux",
    url: `https://stream.mux.com/${b.vod_playback_id}.m3u8`,
    video_url: `https://stream.mux.com/${b.vod_playback_id}.m3u8`,
    embed_url: `https://player.mux.com/${b.vod_playback_id}`,
    thumbnail_url: `https://image.mux.com/${b.vod_playback_id}/thumbnail.jpg?time=30`,
    tournament_id: b.tournament_id,
    game_id: t.game_id,
    duration_seconds: b.duration_seconds,
    aspect_ratio: "16:9",
    visibility: "public",
    moderation_status: "approved",
    auto_generated: true,
    published_at: new Date().toISOString(),
  }).select("id").single()
  if (error || !m) { console.error("[production] media insert", error); return null }
  await admin.from("tournament_broadcasts").update({ media_id: m.id }).eq("id", b.id).is("media_id", null)
  return m.id
}
