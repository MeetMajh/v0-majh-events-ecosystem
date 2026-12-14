import "server-only"
import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from "livekit-server-sdk"
import { createAdminClient } from "@/lib/supabase/server"
import { createMuxLiveStream } from "@/lib/mux"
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

export type ProductionResult = { ok: boolean; reason?: string; playbackId?: string | null; outputs?: number }

export async function startProduction(tournamentId: string, userId: string, origin: string): Promise<ProductionResult> {
  const admin = createAdminClient()
  const { data: t } = await admin.from("tournaments").select("id, tenant_id").eq("id", tournamentId).maybeSingle()
  if (!t) return { ok: false, reason: "Tournament not found." }

  const { data: current } = await admin.from("tournament_productions").select("status, egress_id").eq("tournament_id", tournamentId).maybeSingle()
  if (current?.status === "live" || current?.status === "starting") return { ok: false, reason: "This production is already on air." }

  for (const feature of ["tstream_feature_table", "tstream_egress"]) {
    const running = await featureRunning(feature, { db: admin, tenantId: t.tenant_id })
    if (!running.running) return { ok: false, reason: notRunningMessage(running) ?? `${feature} is switched off on the switchboard.` }
  }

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
    await record(tournamentId, {
      status: "live", egress_id: egress.egressId, mux_live_stream_id: mux.muxStreamId, mux_playback_id: mux.playbackId ?? null,
      outputs: urls.length,
    })
    return { ok: true, playbackId: mux.playbackId ?? null, outputs: urls.length }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error("[production] start failed", tournamentId, err)
    await record(tournamentId, { status: "failed", note: reason.slice(0, 300) })
    return { ok: false, reason }
  }
}

export async function stopProduction(tournamentId: string): Promise<ProductionResult> {
  const admin = createAdminClient()
  const { data: p } = await admin.from("tournament_productions").select("status, egress_id").eq("tournament_id", tournamentId).maybeSingle()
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
