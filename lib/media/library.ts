import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { mux } from "@/lib/mux"

/*
  One media library (public.player_media) for everything recorded on MAJH, so every video has the same views,
  likes, dislikes, saves, shares, comments and moderation (media_engage, migrations 149-151):

    uploads        the browser sends the file straight to Mux (a direct upload: no size limit from our server);
                   the row waits as moderation_status 'processing' until Mux says the video is ready.
    live clips     "Clip" during a recorded studio stream cuts the last N seconds from the recording in progress
                   (a Mux clip of the live stream's active asset), owned by whoever clipped it.
    replays        a studio (browser) or OBS stream's recording, once Mux has made it, becomes a 'vod' item.
    broadcasts     tournament productions (lib/streaming/production.ts, migration 171), 'full_match'.

  Mux tells us a video is ready through the webhook (/api/webhooks/mux): every asset we create carries
  passthrough "media:<player_media id>", and markMediaReady fills in the row. Writes here use the service role.
*/

export const MEDIA_PASSTHROUGH = "media:"

const muxUrls = (playbackId: string) => ({
  url: `https://stream.mux.com/${playbackId}.m3u8`,
  video_url: `https://stream.mux.com/${playbackId}.m3u8`,
  embed_url: `https://player.mux.com/${playbackId}`,
  thumbnail_url: `https://image.mux.com/${playbackId}/thumbnail.jpg`,
})

/** Mux finished a video we asked for: the row becomes playable (and public if it was meant to be). */
export async function markMediaReady(mediaId: string, playbackId: string, durationSeconds: number | null, assetId: string) {
  const admin = createAdminClient()
  const { data: m } = await admin.from("player_media")
    .select("id, visibility, scheduled_live_at, moderation_status").eq("id", mediaId).maybeSingle()
  if (!m) return false
  const now = new Date().toISOString()
  const scheduled = m.scheduled_live_at && Date.parse(m.scheduled_live_at) > Date.now()
  const live = !scheduled && m.visibility === "public"
  await admin.from("player_media").update({
    ...muxUrls(playbackId),
    source_type: "mux",
    storage_path: `mux:${assetId}`,
    duration_seconds: durationSeconds == null ? null : Math.round(durationSeconds),
    // a moderator's decision stands; otherwise a processed video is approved like the old uploads were
    moderation_status: m.moderation_status === "processing" ? "approved" : m.moderation_status,
    is_live: live,
    went_live_at: live ? now : null,
    published_at: now,
    updated_at: now,
  }).eq("id", mediaId)
  // A replay uploaded from the streamer's own device (the cloud recorder couldn't run) becomes that stream's replay,
  // so its watch page plays it like any other recording. Never overwrites a cloud recording.
  const { data: link } = await admin.from("player_media").select("media_type, stream_id").eq("id", mediaId).maybeSingle()
  if (link?.media_type === "vod" && link.stream_id) {
    await admin.from("stream_sessions").update({
      mux_vod_playback_id: playbackId, recording_status: "ready",
      recording_note: "Recorded on the streamer's device: the cloud recorder wasn't available for this stream.",
      updated_at: now,
    }).eq("id", link.stream_id).is("mux_vod_playback_id", null).is("livekit_egress_id", null)
  }
  return true
}

/** Mux could not process it: the owner sees why instead of a video that never arrives. */
export async function markMediaFailed(mediaId: string, reason: string) {
  await createAdminClient().from("player_media")
    .update({ moderation_status: "rejected", rejection_reason: reason.slice(0, 300), updated_at: new Date().toISOString() })
    .eq("id", mediaId).eq("moderation_status", "processing")
}

export type NewVideo = {
  title: string
  description?: string | null
  mediaType?: "clip" | "highlight" | "vod" | "full_match" | "tutorial" | "video"
  category?: string | null
  visibility?: "public" | "unlisted" | "private"
  gameId?: string | null
  tournamentId?: string | null
  scheduledLiveAt?: string | null
  /** A studio stream this upload is the replay of (the streamer's own device recording, when the cloud recorder couldn't run). */
  streamId?: string | null
}

/** A row for a video the owner is about to upload, plus a one-time Mux upload address for the browser. */
export async function startVideoUpload(ownerId: string, v: NewVideo, corsOrigin: string) {
  const admin = createAdminClient()
  const { data: m, error } = await admin.from("player_media").insert({
    player_id: ownerId,
    title: v.title.slice(0, 200),
    description: v.description?.slice(0, 5000) ?? null,
    media_type: v.mediaType ?? "video",
    category: v.category ?? null,
    visibility: v.visibility ?? "public",
    game_id: v.gameId ?? null,
    tournament_id: v.tournamentId ?? null,
    scheduled_live_at: v.scheduledLiveAt ?? null,
    stream_id: v.streamId ?? null,
    source_type: "mux",
    url: "", // filled in by markMediaReady when Mux has made the video
    moderation_status: "processing",
    aspect_ratio: "16:9",
  }).select("id").single()
  if (error || !m) throw new Error(error?.message ?? "Could not save the video")
  try {
    const upload = await mux.video.uploads.create({
      cors_origin: corsOrigin,
      timeout: 3600,
      // basic quality: free input, storage at the lowest rate; 1080p is the most anyone watches here
      new_asset_settings: {
        playback_policies: ["public"], passthrough: `${MEDIA_PASSTHROUGH}${m.id}`,
        video_quality: "basic", max_resolution_tier: "1080p",
      },
    })
    return { mediaId: m.id as string, uploadUrl: upload.url as string }
  } catch (e) {
    await admin.from("player_media").delete().eq("id", m.id)
    throw e
  }
}

/**
 * Clip the last `seconds` of a live studio stream that is being recorded. Anyone watching a public stream with
 * clips allowed may clip it (the clip is theirs, credited to the stream). Returns the new media id.
 */
export async function createLiveClip(clipperId: string, sessionId: string, title: string, seconds: number) {
  const admin = createAdminClient()
  const { data: s } = await admin.from("stream_sessions")
    .select("id, user_id, title, status, visibility, clips_enabled, mux_stream_id, recording_status, game_id")
    .eq("id", sessionId).maybeSingle()
  if (!s) return { ok: false as const, reason: "This stream doesn't exist." }
  if (s.status !== "live") return { ok: false as const, reason: "Clips are made while the stream is live." }
  if (!s.clips_enabled) return { ok: false as const, reason: "The streamer has turned clips off." }
  if (s.visibility !== "public" && s.user_id !== clipperId) return { ok: false as const, reason: "Only the streamer can clip a private stream." }
  if (s.recording_status !== "recording" || !s.mux_stream_id) {
    return { ok: false as const, reason: "This stream isn't being recorded, so there is nothing to clip yet." }
  }
  const stream = await mux.video.liveStreams.retrieve(s.mux_stream_id)
  const active = stream.active_asset_id
  if (!active) return { ok: false as const, reason: "The recording hasn't started yet. Try again in a few seconds." }
  const asset = await mux.video.assets.retrieve(active)
  const elapsed = Math.max(1, Math.floor(Date.now() / 1000 - Number(asset.created_at)))
  const length = Math.min(120, Math.max(5, Math.round(seconds)))
  const start = Math.max(0, elapsed - length)

  const { data: m, error } = await admin.from("player_media").insert({
    player_id: clipperId,
    title: (title.trim() || `Clip from ${s.title ?? "a MAJH stream"}`).slice(0, 200),
    description: `Clipped live from ${s.title ?? "a MAJH Studio stream"}.`,
    media_type: "clip",
    category: "clip",
    visibility: "public",
    game_id: s.game_id ?? null,
    stream_id: s.id,
    source_type: "mux",
    url: "", // filled in by markMediaReady when Mux has made the video
    moderation_status: "processing",
    aspect_ratio: "16:9",
    duration_seconds: elapsed - start,
  }).select("id").single()
  if (error || !m) return { ok: false as const, reason: error?.message ?? "Could not save the clip." }
  try {
    await mux.video.assets.create({
      inputs: [{ url: `mux://assets/${active}`, start_time: start, end_time: elapsed }],
      playback_policies: ["public"],
      passthrough: `${MEDIA_PASSTHROUGH}${m.id}`,
      video_quality: "basic",
      max_resolution_tier: "1080p",
    })
  } catch (e) {
    await admin.from("player_media").delete().eq("id", m.id)
    return { ok: false as const, reason: e instanceof Error ? e.message.slice(0, 200) : "Mux refused the clip." }
  }
  return { ok: true as const, mediaId: m.id as string, seconds: elapsed - start }
}

/**
 * A stream's replay joins the library once (by stream id). Studio = stream_sessions, OBS = user_streams.
 * Public streams publish publicly; private ones stay unlisted (only people with the link).
 */
export async function publishStreamReplay(kind: "studio" | "obs", streamId: string): Promise<string | null> {
  const admin = createAdminClient()
  const { data: existing } = await admin.from("player_media").select("id").eq("stream_id", streamId).eq("media_type", "vod").maybeSingle()
  if (existing) return existing.id as string
  const row = kind === "studio"
    ? (await admin.from("stream_sessions").select("id, user_id, title, description, game_id, visibility, mux_vod_playback_id, started_at, ended_at")
        .eq("id", streamId).maybeSingle()).data
    : (await admin.from("user_streams").select("id, user_id, title, description, game_id, is_public, mux_vod_playback_id, started_at, ended_at, duration_seconds")
        .eq("id", streamId).maybeSingle()).data
  const r = row as {
    user_id: string; title: string | null; description: string | null; game_id: string | null; visibility?: string; is_public?: boolean
    mux_vod_playback_id: string | null; started_at: string | null; ended_at: string | null; duration_seconds?: number | null
  } | null
  if (!r?.mux_vod_playback_id || !r.user_id) return null
  const isPublic = kind === "studio" ? r.visibility === "public" : r.is_public !== false
  const day = r.started_at ? new Date(r.started_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : ""
  const duration = r.duration_seconds ?? (r.started_at && r.ended_at ? Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 1000) : null)
  const now = new Date().toISOString()
  const { data: m, error } = await admin.from("player_media").insert({
    player_id: r.user_id,
    title: `${r.title || "MAJH stream"}${day ? ` (${day})` : ""}`.slice(0, 200),
    description: r.description ?? "The full stream, recorded live on MAJH.",
    media_type: "vod",
    category: "stream",
    ...muxUrls(r.mux_vod_playback_id),
    source_type: "mux",
    stream_id: streamId,
    game_id: r.game_id,
    duration_seconds: duration,
    aspect_ratio: "16:9",
    visibility: isPublic ? "public" : "unlisted",
    moderation_status: "approved",
    auto_generated: true,
    is_live: isPublic,
    went_live_at: isPublic ? now : null,
    published_at: now,
  }).select("id").single()
  if (error || !m) {
    console.error("[media] replay insert", kind, streamId, error)
    return null
  }
  return m.id as string
}
