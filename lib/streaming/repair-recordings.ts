import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { deleteMuxLiveStream, mux } from "@/lib/mux"
import { publishStreamReplay } from "@/lib/media/library"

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
