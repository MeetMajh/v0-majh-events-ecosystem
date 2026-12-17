import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { deleteMuxLiveStream, mux } from "@/lib/mux"
import { MEDIA_PASSTHROUGH, markMediaFailed, markMediaReady, publishStreamReplay } from "@/lib/media/library"
import { EgressClient } from "livekit-server-sdk"

const withTimeout = <T,>(p: Promise<T>, ms = 8000) =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("Mux did not answer in time")), ms))])

/*
  Files Studio recordings whose Mux "asset ready" webhook never arrived: asks Mux for the recording of each ended stream
  still marked recording/processing, stores its replay and publishes it to the media library (or marks the recording
  failed when Mux got no video). Run every 10 minutes by /api/cron/stream-sources-check and on demand by admins
  (/api/studio/streaming-check, action repair_replays).
*/
export async function repairStudioRecordings(): Promise<{ repaired: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const admin = createAdminClient()
  const repaired: string[] = []
  const skipped: Array<{ id: string; reason: string }> = []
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
  return { repaired, skipped }
}

/*
  Stops any recording or broadcast LiveKit is still running that no live stream or production owns (e.g. a double-tapped
  Go Live). A web recording never stops by itself, so an orphan would hold one of the plan's recorders and bill for hours.
*/
export async function stopOrphanRecordings(): Promise<{ stopped: string[] }> {
  const host = (() => { try { return new URL((process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "").trim()).host } catch { return "" } })()
  const key = (process.env.LIVEKIT_API_KEY ?? "").trim()
  const secret = (process.env.LIVEKIT_API_SECRET ?? "").trim()
  if (!host || !key || !secret) return { stopped: [] }
  const client = new EgressClient(`https://${host}`, key, secret)
  const active = await withTimeout(client.listEgress({ active: true }))
  if (!active.length) return { stopped: [] }
  const admin = createAdminClient()
  const ids = active.map((e) => e.egressId)
  const [{ data: studios }, { data: productions }] = await Promise.all([
    admin.from("stream_sessions").select("livekit_egress_id").eq("status", "live").in("livekit_egress_id", ids),
    admin.from("tournament_productions").select("egress_id").in("status", ["live", "starting"]).in("egress_id", ids),
  ])
  const owned = new Set([
    ...(studios ?? []).map((r) => r.livekit_egress_id as string),
    ...(productions ?? []).map((r) => r.egress_id as string),
  ])
  // give a just-started recording a minute to be saved against its stream
  const cutoff = Date.now() - 60_000
  const stopped: string[] = []
  for (const e of active) {
    if (owned.has(e.egressId) || Number(e.startedAt) / 1e6 > cutoff) continue
    try {
      await client.stopEgress(e.egressId)
      stopped.push(e.egressId)
    } catch (err) {
      console.warn("[recordings] could not stop orphan", e.egressId, err instanceof Error ? err.message : err)
    }
  }
  return { stopped }
}

/*
  Videos on Mux whose length MAJH doesn't know yet (uploaded before lengths were saved, or the webhook missed): ask Mux
  for each asset's duration, so the storage report (media_storage_report, migration 189) counts every stored minute.
  The asset is found from storage_path ("mux:<asset id>") or, failing that, from the playback id in video_url.
*/
export async function fillMissingVideoLengths(limit = 25): Promise<{ filled: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const admin = createAdminClient()
  const filled: string[] = []
  const skipped: Array<{ id: string; reason: string }> = []
  const { data: rows } = await admin
    .from("player_media")
    .select("id, storage_path, video_url, url")
    .is("duration_seconds", null)
    .or("source_type.eq.mux,storage_path.like.mux:%")
    .neq("moderation_status", "processing")
    .limit(limit)
  for (const r of rows ?? []) {
    try {
      let assetId = typeof r.storage_path === "string" && r.storage_path.startsWith("mux:") ? r.storage_path.slice(4) : null
      if (!assetId) {
        const pb = /stream\.mux\.com\/([A-Za-z0-9]+)/.exec(`${r.video_url ?? ""} ${r.url ?? ""}`)?.[1]
        if (pb) {
          const ref = await withTimeout(mux.video.playbackIds.retrieve(pb))
          if (ref.object?.type === "asset") assetId = ref.object.id
        }
      }
      if (!assetId) { skipped.push({ id: r.id, reason: "no Mux asset on record" }); continue }
      const asset = await withTimeout(mux.video.assets.retrieve(assetId))
      if (asset.duration == null) { skipped.push({ id: r.id, reason: `asset is ${asset.status}` }); continue }
      await admin.from("player_media").update({ duration_seconds: Math.round(asset.duration), storage_path: `mux:${assetId}` }).eq("id", r.id)
      filled.push(r.id)
    } catch (err) {
      skipped.push({ id: r.id, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { filled, skipped }
}

/*
  Uploads stuck at "processing": the video reached Mux but its "asset ready" webhook never came. Every Mux asset MAJH makes
  carries passthrough "media:<player_media id>", so the newest assets are matched to waiting rows and marked ready (or
  failed). Rows waiting under 10 minutes are left to the webhook.
*/
export async function settleStuckUploads(): Promise<{ settled: string[]; waiting: string[] }> {
  const admin = createAdminClient()
  const cutoff = new Date(Date.now() - 10 * 60_000).toISOString()
  const { data: rows } = await admin.from("player_media").select("id").eq("moderation_status", "processing").lt("created_at", cutoff).limit(50)
  if (!rows?.length) return { settled: [], waiting: [] }
  const want = new Set(rows.map((r) => r.id as string))
  const settled: string[] = []
  const page = await withTimeout(mux.video.assets.list({ limit: 100 }))
  for (const a of page.data ?? []) {
    const id = a.passthrough?.startsWith(MEDIA_PASSTHROUGH) ? a.passthrough.slice(MEDIA_PASSTHROUGH.length) : null
    if (!id || !want.has(id)) continue
    if (a.status === "ready") {
      const pb = a.playback_ids?.find((p) => p.policy === "public")?.id ?? a.playback_ids?.[0]?.id
      if (pb && (await markMediaReady(id, pb, a.duration ?? null, a.id))) settled.push(id)
    } else if (a.status === "errored") {
      await markMediaFailed(id, a.errors?.messages?.join("; ") || "Mux could not process this video.")
      settled.push(id)
    }
    want.delete(id)
  }
  // not an asset yet: did the upload itself finish? (a browser upload that never completed times out at Mux)
  if (want.size) {
    const uploads = await withTimeout(mux.video.uploads.list({ limit: 100 }))
    for (const u of uploads.data ?? []) {
      const pt = u.new_asset_settings?.passthrough
      const id = pt?.startsWith(MEDIA_PASSTHROUGH) ? pt.slice(MEDIA_PASSTHROUGH.length) : null
      if (!id || !want.has(id)) continue
      if (u.status === "timed_out" || u.status === "cancelled" || u.status === "errored") {
        await markMediaFailed(id, u.status === "errored"
          ? "The upload failed at Mux. Upload the file again."
          : "The upload didn't finish (the page was closed or the connection dropped before the whole file was sent). Upload it again.")
        settled.push(id)
        want.delete(id)
      }
    }
  }
  return { settled, waiting: [...want] }
}
