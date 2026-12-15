import { NextRequest, NextResponse } from "next/server"
import { fileRecording } from "@/lib/streaming/production"
import crypto from "crypto"
import { deleteMuxLiveStream } from "@/lib/mux"
import { createAdminClient } from "@/lib/supabase/server"
import { MEDIA_PASSTHROUGH, markMediaFailed, markMediaReady, publishStreamReplay } from "@/lib/media/library"

/*
  Mux webhook: keeps OBS streams (public.user_streams) in step with Mux.

    video.live_stream.active  -> the stream is live (live page and watch page pick it up in real time)
    video.live_stream.idle    -> the stream has ended
    video.asset.ready         -> the recording is ready: its playback ID becomes the replay
                                 (matched by the asset's live_stream_id; migration 135). A studio
                                 session's recording (stream_sessions.mux_stream_id, migration 136)
                                 is stored there and its one-off Mux live stream deleted.
    video.live_stream.deleted -> the stream was deleted in Mux
    passthrough "media:<id>"  -> an upload or live clip for the media library (lib/media/library.ts):
                                 ready fills in the video, errored tells the owner why. A studio or OBS
                                 replay is also published to the library once (publishStreamReplay).

  Every request must carry a valid Mux signature made with MUX_WEBHOOK_SECRET, at most 5 minutes
  old. Without the secret, requests are accepted only outside production (local testing), so a
  stranger can never mark a creator's stream live or ended.
*/

const TOLERANCE_SECONDS = 300

type MuxWebhookEvent = {
  type: string
  data: {
    id: string
    status?: string
    live_stream_id?: string
    passthrough?: string
    duration?: number
    errors?: { messages?: string[] }
    playback_ids?: Array<{ id: string; policy: string }>
  }
}

function verifyMuxSignature(body: string, header: string | null): { ok: boolean; reason?: string } {
  const secret = process.env.MUX_WEBHOOK_SECRET
  const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production"
  if (!secret) {
    return production ? { ok: false, reason: "MUX_WEBHOOK_SECRET is not set" } : { ok: true }
  }
  if (!header) return { ok: false, reason: "missing signature" }
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=")
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()]
    }),
  ) as Record<string, string>
  const t = Number(parts.t)
  const v1 = parts.v1
  if (!t || !v1) return { ok: false, reason: "malformed signature" }
  if (Math.abs(Date.now() / 1000 - t) > TOLERANCE_SECONDS) return { ok: false, reason: "signature too old" }
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")
  const a = Buffer.from(v1, "hex")
  const b = Buffer.from(expected, "hex")
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: "bad signature" }
  return { ok: true }
}

export async function POST(request: NextRequest) {
  const body = await request.text()
  const check = verifyMuxSignature(body, request.headers.get("mux-signature"))
  if (!check.ok) {
    console.error("[mux webhook] refused:", check.reason)
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  let event: MuxWebhookEvent
  try {
    event = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 })
  }

  const admin = createAdminClient()
  const now = new Date().toISOString()

  try {
    switch (event.type) {
      case "video.live_stream.active": {
        const playbackId = event.data.playback_ids?.find((p) => p.policy === "public")?.id ?? event.data.playback_ids?.[0]?.id
        const { error } = await admin
          .from("user_streams")
          .update({
            status: "live",
            started_at: now,
            ended_at: null,
            updated_at: now,
            ...(playbackId ? { mux_playback_id: playbackId, playback_url: `https://stream.mux.com/${playbackId}.m3u8` } : {}),
          })
          .eq("mux_stream_id", event.data.id)
        if (error) throw error
        break
      }

      case "video.live_stream.idle": {
        const { data: rows, error } = await admin
          .from("user_streams")
          .update({ status: "ended", ended_at: now, updated_at: now, viewer_count: 0 })
          .eq("mux_stream_id", event.data.id)
          .eq("status", "live")
          .select("id, started_at")
        if (error) throw error
        for (const r of rows ?? []) {
          if (r.started_at) {
            const seconds = Math.max(0, Math.round((Date.parse(now) - Date.parse(r.started_at)) / 1000))
            await admin.from("user_streams").update({ duration_seconds: seconds }).eq("id", r.id)
          }
        }
        break
      }

      case "video.asset.ready": {
        const liveStreamId = event.data.live_stream_id
        const playbackId = event.data.playback_ids?.find((p) => p.policy === "public")?.id ?? event.data.playback_ids?.[0]?.id
        // An upload or a live clip for the media library (lib/media/library.ts): passthrough "media:<id>"
        if (event.data.passthrough?.startsWith(MEDIA_PASSTHROUGH) && playbackId) {
          await markMediaReady(event.data.passthrough.slice(MEDIA_PASSTHROUGH.length), playbackId, event.data.duration ?? null, event.data.id)
          break
        }
        if (liveStreamId && playbackId) {
          // A tournament production (migration 169)?
          if (await fileRecording(liveStreamId, event.data.id, playbackId, (event.data as { duration?: number }).duration ?? null)) break
          // A browser-studio recording (LiveKit egress -> a one-off Mux stream, migration 136)?
          const { data: studio } = await admin
            .from("stream_sessions")
            .select("id")
            .eq("mux_stream_id", liveStreamId)
            .maybeSingle()
          if (studio) {
            const { error } = await admin
              .from("stream_sessions")
              .update({
                mux_asset_id: event.data.id,
                mux_vod_playback_id: playbackId,
                thumbnail_url: `https://image.mux.com/${playbackId}/thumbnail.jpg`,
                recording_status: "ready",
                recording_note: null,
                updated_at: now,
              })
              .eq("id", studio.id)
            if (error) throw error
            // The one-off Mux live stream has done its job; the recording (asset) stays.
            await deleteMuxLiveStream(liveStreamId)
            // the replay joins the media library (views, likes, comments, shares, moderation)
            await publishStreamReplay("studio", studio.id)
            break
          }
          // Otherwise an OBS stream: the most recent broadcast of this Mux live stream gets the recording.
          const { data: latest } = await admin
            .from("user_streams")
            .select("id")
            .eq("mux_stream_id", liveStreamId)
            .order("started_at", { ascending: false, nullsFirst: false })
            .limit(1)
            .maybeSingle()
          if (latest) {
            const { error } = await admin
              .from("user_streams")
              .update({
                mux_asset_id: event.data.id,
                mux_vod_playback_id: playbackId,
                playback_url: `https://stream.mux.com/${playbackId}.m3u8`,
                thumbnail_url: `https://image.mux.com/${playbackId}/thumbnail.jpg`,
                updated_at: now,
              })
              .eq("id", latest.id)
            if (error) throw error
            await publishStreamReplay("obs", latest.id)
          }
        }
        break
      }

      case "video.asset.errored": {
        if (event.data.passthrough?.startsWith(MEDIA_PASSTHROUGH)) {
          await markMediaFailed(event.data.passthrough.slice(MEDIA_PASSTHROUGH.length),
            `Mux couldn't process this video${event.data.errors?.messages?.length ? `: ${event.data.errors.messages.join("; ")}` : "."}`)
          break
        }
        const liveStreamId = event.data.live_stream_id
        if (liveStreamId) {
          await admin
            .from("tournament_broadcasts")
            .update({ recording_status: "failed", note: "Mux could not process the recording" })
            .eq("mux_live_stream_id", liveStreamId)
          await admin
            .from("stream_sessions")
            .update({ recording_status: "failed", recording_note: "Mux could not process the recording", updated_at: now })
            .eq("mux_stream_id", liveStreamId)
        }
        break
      }

      case "video.live_stream.deleted": {
        await admin
          .from("user_streams")
          .update({ status: "ended", ended_at: now, updated_at: now })
          .eq("mux_stream_id", event.data.id)
          .eq("status", "live")
        break
      }

      default:
        break
    }
  } catch (err) {
    console.error("[mux webhook] handling failed", event.type, err)
    // 500 so Mux retries.
    return NextResponse.json({ error: "Handling failed" }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
