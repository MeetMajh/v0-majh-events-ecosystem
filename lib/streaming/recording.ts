import "server-only"
import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"
import { createMuxLiveStream } from "@/lib/mux"
import { featureRunning, notRunningMessage } from "@/lib/switches"
import { recorderKey } from "@/lib/streaming/recorder-key"

/*
  Recording studio streams (migration 136).

  When a studio session goes live:
    1. a Mux live stream is created for it (its own, one-off),
    2. LiveKit's web egress opens our own recording page, /overlay/studio/stream/<session>?key=<recorder key>
       (the stream as viewers see it: screen, camera in the corner, sound), and pushes it to that Mux stream.
       (Room-composite egress used LiveKit's template page, which failed with "Start signal not received" when
       the room had no video yet at go-live, e.g. a phone; our page needs no start signal. Fixed 2026-12-16.)
    3. Mux records it; when the stream ends the Mux webhook stores the recording's playback ID on the
       session (mux_vod_playback_id, recording_status 'ready') and deletes the one-off Mux stream.

  Only while the platform runs `tstream_egress` (switchboard; metered on LiveKit egress, D-025). If it
  is off or capped, the stream still goes live, unrecorded, and the session says why.
  Nothing here can stop a broadcast: every failure is recorded on the session and logged.
*/

function egressClient(): EgressClient {
  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL?.trim()
  const key = process.env.LIVEKIT_API_KEY?.trim()
  const secret = process.env.LIVEKIT_API_SECRET?.trim()
  if (!url || !key || !secret) throw new Error("LiveKit is not configured")
  return new EgressClient(`https://${new URL(url).host}`, key, secret)
}

async function note(sessionId: string, fields: Record<string, unknown>) {
  await createAdminClient()
    .from("stream_sessions")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", sessionId)
}

export async function startStudioRecording(sessionId: string, origin: string): Promise<{ recording: boolean; reason?: string }> {
  const admin = createAdminClient()
  const { data: session } = await admin
    .from("stream_sessions")
    .select("id, livekit_room_name, livekit_egress_id, status")
    .eq("id", sessionId)
    .maybeSingle()
  if (!session?.livekit_room_name || session.status !== "live") {
    return { recording: false, reason: "not live" }
  }
  if (session.livekit_egress_id) return { recording: true }

  const running = await featureRunning("tstream_egress", { db: admin })
  if (!running.running) {
    const reason = notRunningMessage(running) ?? "Recording is switched off"
    await note(sessionId, { recording_status: "off", recording_note: reason })
    return { recording: false, reason }
  }

  await note(sessionId, { recording_status: "starting", recording_note: null })
  try {
    const mux = await createMuxLiveStream()
    await note(sessionId, { mux_stream_id: mux.muxStreamId, mux_playback_id: mux.playbackId ?? null })

    const output = new StreamOutput({
      protocol: StreamProtocol.RTMP,
      urls: [`${mux.rtmpUrl}/${mux.streamKey}`],
    })
    const page = `${origin}/overlay/studio/stream/${sessionId}?key=${recorderKey(sessionId)}`
    const egress = await egressClient().startWebEgress(page, output, {
      encodingOptions: EncodingOptionsPreset.H264_1080P_30,
      awaitStartSignal: false,
    })
    await note(sessionId, { livekit_egress_id: egress.egressId, recording_status: "recording" })
    return { recording: true }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error("[recording] could not start", sessionId, err)
    await note(sessionId, { recording_status: "failed", recording_note: reason.slice(0, 300) })
    return { recording: false, reason }
  }
}

export async function stopStudioRecording(sessionId: string): Promise<void> {
  const admin = createAdminClient()
  const { data: session } = await admin
    .from("stream_sessions")
    .select("livekit_egress_id, recording_status")
    .eq("id", sessionId)
    .maybeSingle()
  if (!session?.livekit_egress_id) return
  try {
    await egressClient().stopEgress(session.livekit_egress_id)
  } catch (err) {
    // Already stopped (the room closed first) is fine.
    console.warn("[recording] stop egress", sessionId, err instanceof Error ? err.message : err)
  }
  if (session.recording_status === "recording" || session.recording_status === "starting") {
    await note(sessionId, { recording_status: "processing" })
  }
}
