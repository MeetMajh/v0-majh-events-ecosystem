import "server-only"
import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"
import { createMuxLiveStream, deleteMuxLiveStream } from "@/lib/mux"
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
  const waitingBefore = (await admin.from("stream_sessions").select("recording_status").eq("id", sessionId).maybeSingle()).data?.recording_status === "waiting"

  const running = await featureRunning("tstream_egress", { db: admin })
  if (!running.running) {
    const reason = notRunningMessage(running) ?? "Recording is switched off"
    await note(sessionId, { recording_status: "off", recording_note: reason })
    return { recording: false, reason }
  }

  // one recorder per stream: claim the start atomically, so a double-tapped Go Live (or two heartbeats at once)
  // can't start two recordings. Two orphaned recordings from one Go Live kept running for hours on 2026-12-17.
  const { data: claimed } = await admin
    .from("stream_sessions")
    .update({ recording_status: "starting", ...(waitingBefore ? {} : { recording_note: null }), updated_at: new Date().toISOString() })
    .eq("id", sessionId)
    .is("livekit_egress_id", null)
    .or("recording_status.is.null,recording_status.in.(waiting,failed,off)")
    .select("id")
  if (!claimed?.length) return { recording: true }
  let muxStreamId: string | null = null
  try {
    const mux = await createMuxLiveStream()
    muxStreamId = mux.muxStreamId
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
    await note(sessionId, {
      livekit_egress_id: egress.egressId, recording_status: "recording",
      recording_note: waitingBefore ? "Recording started late: the recorder was busy when you went live." : null,
    })
    return { recording: true }
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    if (muxStreamId) await deleteMuxLiveStream(muxStreamId).catch(() => undefined)
    // LiveKit's plan allows a fixed number of recordings at once: wait for a free one (every heartbeat retries)
    if (/concurrent|limit/i.test(raw)) {
      const reason = "Every recorder is busy with other streams right now. Your stream is live; recording starts by itself as soon as one is free."
      await note(sessionId, { recording_status: "waiting", recording_note: reason, mux_stream_id: null, mux_playback_id: null })
      return { recording: false, reason }
    }
    // LiveKit's plan has a monthly allowance of recording minutes; once it is used up nothing records in the cloud until
    // the plan renews or is upgraded. The Studio then records on the streamer's own device and uploads that as the replay.
    if (/minutes exceeded|quota/i.test(raw)) {
      const reason = "The cloud recorder is out of minutes for this month, so this stream records on your device and uploads when you end."
      console.error("[recording] LiveKit egress minutes used up", sessionId)
      await note(sessionId, { recording_status: "failed", recording_note: reason, mux_stream_id: null, mux_playback_id: null })
      return { recording: false, reason }
    }
    console.error("[recording] could not start", sessionId, err)
    await note(sessionId, { recording_status: "failed", recording_note: raw.slice(0, 300) })
    return { recording: false, reason: raw }
  }
}

export async function stopStudioRecording(sessionId: string): Promise<void> {
  const admin = createAdminClient()
  const { data: session } = await admin
    .from("stream_sessions")
    .select("livekit_egress_id, recording_status")
    .eq("id", sessionId)
    .maybeSingle()
  if (session?.recording_status === "waiting") {
    await note(sessionId, { recording_status: "failed", recording_note: "Not recorded: no recorder came free during the stream." })
    return
  }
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

/*
  Called on every heartbeat of a live Studio stream (the Studio tab, or the MAJH app while it shares the phone's screen):
  a recording that is waiting for a free recorder is tried again.
*/
export async function retryWaitingRecording(sessionId: string, origin: string): Promise<void> {
  const { data } = await createAdminClient().from("stream_sessions").select("recording_status, status").eq("id", sessionId).maybeSingle()
  if (data?.status === "live" && data.recording_status === "waiting") await startStudioRecording(sessionId, origin)
}
