import "server-only"
import { createAdminClient } from "@/lib/supabase/server"
import { mux } from "@/lib/mux"
import { r2Config, r2Delete, r2Put, r2Size, r2UploadStream } from "@/lib/storage/r2"

/*
  The archive sweep (retention plan phase 4, migration 191). The database decides what is due (public.media_archive_due,
  only while feature_running('media_archive')); this file does the outside work and reports each step back with
  public.media_archive_step, which checks the row is where the step expects it, so a repeated run never double-acts.

  hot -> "preparing": Mux is asked for temporary master access (the full-quality MP4 it keeps for 24 hours).
  archiving -> "archived": once the master is ready it is streamed into R2 (archive/<media id>.mp4) with its poster frame,
  the size in R2 is checked against what was downloaded, the row is switched to R2 (it plays through /api/media/<id>/play),
  and only then is the Mux asset deleted. Anything that fails goes back to hot with a note (three tries).
  archived -> notice_1 -> notice_2 (notifications) -> deleted (R2 objects removed first).
*/

type Due = {
  id: string; action: string; storage_path: string | null; video_url: string | null; url: string | null
  thumbnail_url: string | null; title: string | null; archive_started_at: string | null; archive_attempts: number
}
export type SweepResult = { running: boolean; reason?: string; done: Array<{ id: string; step: string; note?: string }>; skipped: number }

const withTimeout = <T,>(p: Promise<T>, ms = 15000) =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("Mux did not answer in time")), ms))])

export const archiveKey = (mediaId: string) => `archive/${mediaId}.mp4`
export const posterKey = (mediaId: string) => `archive/${mediaId}.jpg`

async function assetFor(d: Due): Promise<string | null> {
  if (d.storage_path?.startsWith("mux:")) return d.storage_path.slice(4)
  const pb = /stream\.mux\.com\/([A-Za-z0-9]+)/.exec(`${d.video_url ?? ""} ${d.url ?? ""}`)?.[1]
  if (!pb) return null
  const ref = await withTimeout(mux.video.playbackIds.retrieve(pb))
  return ref.object?.type === "asset" ? ref.object.id : null
}

export async function runArchiveSweep(budgetMs = 600_000): Promise<SweepResult> {
  const started = Date.now()
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("media_archive_due", { p_limit: 50 })
  if (error) throw new Error(error.message)
  const due = data as { running: boolean; reason?: string; items: Due[] }
  if (!due.running) return { running: false, reason: due.reason, done: [], skipped: 0 }
  if (!r2Config()) return { running: false, reason: "r2_not_configured", done: [], skipped: due.items.length }

  const done: SweepResult["done"] = []
  const step = async (id: string, s: string, args: Record<string, unknown> = {}) => {
    const { data: res, error: e } = await admin.rpc("media_archive_step", { p_media: id, p_step: s, p_args: args })
    const r = res as { ok?: boolean; reason?: string } | null
    done.push({ id, step: s, note: e?.message ?? (r?.ok ? undefined : r?.reason) })
    return !e && r?.ok === true
  }
  let skipped = 0

  for (const d of due.items) {
    // a big copy can take minutes: don't start a new one late in the run (the next run picks it up)
    if (Date.now() - started > budgetMs) { skipped++; continue }
    try {
      if ((d.action === "archive" || d.action === "archive_early") && d.storage_path?.startsWith("r2:")) {
        // already in R2 (a MAJH Recorder replay, migration 236): archiving is just the state change, nothing to copy
        const key = d.storage_path.slice(3)
        const bytes = await r2Size(key)
        if (!bytes) { done.push({ id: d.id, step: "archive", note: "The R2 file is missing." }); continue }
        const poster = (await r2Size(posterKey(d.id)).catch(() => null)) != null
        if (await step(d.id, "preparing")) await step(d.id, "archived", { key, bytes, poster })
      } else if (d.action === "archive" || d.action === "archive_early") {
        const assetId = await assetFor(d)
        if (!assetId) { await step(d.id, "preparing"); await step(d.id, "revert", { note: "No Mux video on record for this item." }); continue }
        await withTimeout(mux.video.assets.updateMasterAccess(assetId, { master_access: "temporary" }))
        await step(d.id, "preparing", { asset_id: assetId })
      } else if (d.action === "archiving") {
        const assetId = d.storage_path?.startsWith("mux:") ? d.storage_path.slice(4) : null
        if (!assetId) { await step(d.id, "revert", { note: "No Mux video on record for this item." }); continue }
        const asset = await withTimeout(mux.video.assets.retrieve(assetId))
        const master = asset.master
        if (master?.status === "errored" || !master) {
          await step(d.id, "revert", { note: "Mux could not prepare the full-quality file; it will be tried again." })
          continue
        }
        if (master.status !== "ready" || !master.url) {
          // still preparing; give up after a day (Mux keeps master access 24 hours)
          if (d.archive_started_at && Date.now() - Date.parse(d.archive_started_at) > 24 * 3600_000) {
            await step(d.id, "revert", { note: "Mux took more than a day to prepare the file; it will be tried again." })
          }
          continue
        }
        const res = await fetch(master.url, { cache: "no-store", signal: AbortSignal.timeout(600_000) })
        if (!res.ok || !res.body) throw new Error(`Downloading the master from Mux failed (${res.status})`)
        const key = archiveKey(d.id)
        const bytes = await r2UploadStream(key, res.body, "video/mp4")
        const inR2 = await r2Size(key)
        if (inR2 !== bytes) throw new Error(`Archive copy didn't match: downloaded ${bytes} bytes, R2 holds ${inR2 ?? "nothing"}`)
        // poster frame, so the page still shows a picture after the Mux asset is gone
        let poster = false
        const pb = asset.playback_ids?.find((p) => p.policy === "public")?.id
        if (pb) {
          const img = await fetch(`https://image.mux.com/${pb}/thumbnail.jpg?width=1280`, { cache: "no-store" }).catch(() => null)
          if (img?.ok) { await r2Put(posterKey(d.id), Buffer.from(await img.arrayBuffer()), "image/jpeg"); poster = true }
        }
        if (await step(d.id, "archived", { key, bytes, poster })) {
          await withTimeout(mux.video.assets.delete(assetId)).catch((err) => {
            done.push({ id: d.id, step: "mux_delete", note: err instanceof Error ? err.message : String(err) })
          })
        }
      } else if (d.action === "notice_1" || d.action === "notice_2") {
        await step(d.id, d.action)
      } else if (d.action === "delete") {
        await r2Delete(archiveKey(d.id))
        await r2Delete(posterKey(d.id))
        await step(d.id, "deleted")
      }
    } catch (err) {
      const note = err instanceof Error ? err.message : String(err)
      if (d.action === "archiving") await step(d.id, "revert", { note: note.slice(0, 280) })
      else done.push({ id: d.id, step: d.action, note })
    }
  }
  return { running: true, done, skipped }
}
