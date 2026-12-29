// MAJH Recorder (migration 236). Runs in Docker on any computer: asks majhevents.com for work, shows the job's MAJH page in Chromium on a
// virtual screen, and records it with ffmpeg (picture + sound). A broadcast is pushed live to its destinations (RTMP), to MAJH viewers as
// HLS in storage, and kept as the replay; a page recording is kept in the media library. It holds only MAJH_URL and its own RECORDER_TOKEN:
// every storage link is signed by majhevents.com for one job. No npm packages: Node 22, Chromium, ffmpeg, Xvfb, PulseAudio.

import { spawn, execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, rm, stat, writeFile, open } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const VERSION = "1.0.0"
const env = (k, d) => (process.env[k] ?? "").trim() || d
const MAJH_URL = env("MAJH_URL", "https://majhevents.com").replace(/\/$/, "")
const TOKEN = env("RECORDER_TOKEN", "")
const NAME = env("RECORDER_NAME", os.hostname())
const W = Number(env("RECORDER_WIDTH", "1920")), H = Number(env("RECORDER_HEIGHT", "1080")), FPS = Number(env("RECORDER_FPS", "30"))
const VKBPS = Number(env("RECORDER_VIDEO_KBPS", "4500")), AKBPS = Number(env("RECORDER_AUDIO_KBPS", "160"))
const PRESET = env("RECORDER_X264_PRESET", "veryfast")
const WORK = env("RECORDER_WORK_DIR", path.join(os.homedir(), "work"))
const POLL_MS = Number(env("RECORDER_POLL_SECONDS", "5")) * 1000
const DISPLAY = `:${env("RECORDER_DISPLAY", "99")}`
const SINK = "majh"
const PART = Math.max(5, Number(env("RECORDER_PART_MB", "64"))) * 1024 * 1024 // storage: every part but the last at least 5 MB
const CHROMIUM = env("CHROMIUM_PATH", ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find((p) => existsSync(p)) ?? "chromium")

const log = (...a) => console.log(new Date().toISOString(), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!/^mrec_[a-f0-9]{48}$/.test(TOKEN)) {
  console.error("RECORDER_TOKEN is missing or malformed. Add a recorder on majhevents.com/dashboard/admin/recorder and paste its three lines into .env.")
  process.exit(1)
}

// ------------------------------------------------------------------ talking to majhevents.com
async function api(route, body) {
  const res = await fetch(`${MAJH_URL}/api/recorder/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(30_000),
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401) throw Object.assign(new Error("MAJH refused this recorder's token (revoked or mistyped)."), { fatal: true })
  return data
}

async function putBuffer(url, buf, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { method: "PUT", body: buf, signal: AbortSignal.timeout(300_000) })
      if (!res.ok) throw new Error(`storage answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`)
      return res.headers.get("etag")
    } catch (err) {
      if (i >= tries) throw err
      await sleep(1000 * i * i)
    }
  }
}

// ------------------------------------------------------------------ the virtual screen and sound card (once per run)
const children = new Set()
function run(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { stdio: opts.stdio ?? ["ignore", "ignore", "pipe"], env: { ...process.env, DISPLAY, ...(opts.env ?? {}) } })
  children.add(p)
  p.on("exit", () => children.delete(p))
  if (p.stderr && opts.label) p.stderr.on("data", (d) => { const s = String(d).trim(); if (s) log(`[${opts.label}]`, s.slice(0, 500)) })
  return p
}
const exec = (cmd, args) => new Promise((resolve, reject) =>
  execFile(cmd, args, { env: { ...process.env, DISPLAY }, maxBuffer: 1 << 20 }, (e, out, err) => (e ? reject(new Error(`${cmd}: ${String(err || e.message).slice(0, 400)}`)) : resolve(String(out)))))

async function startDisplayAndSound() {
  const sock = `/tmp/.X11-unix/X${DISPLAY.slice(1)}`
  if (!existsSync(sock)) {
    run("Xvfb", [DISPLAY, "-screen", "0", `${W}x${H}x24`, "-nolisten", "tcp", "-ac"]) // its keyboard-map warnings are noise
    for (let i = 0; i < 50 && !existsSync(sock); i++) await sleep(100)
    if (!existsSync(sock)) throw new Error("The virtual screen (Xvfb) did not start.")
  }
  try { await exec("pactl", ["info"]) } catch {
    run("pulseaudio", ["--daemonize=no", "--exit-idle-time=-1", "--disallow-exit", "-n",
      "--load=module-native-protocol-unix", `--load=module-null-sink sink_name=${SINK} sink_properties=device.description=MAJH`, "--load=module-always-sink"]) // no desktop bus in a container: its warnings are noise
    for (let i = 0; i < 50; i++) { try { await exec("pactl", ["info"]); break } catch { await sleep(100) } }
  }
  await exec("pactl", ["set-default-sink", SINK])
  log(`screen ${DISPLAY} ${W}x${H}, sound card ${SINK}, Chromium ${CHROMIUM}`)
}

// ------------------------------------------------------------------ one job
function chromium(url, dir) {
  return run(CHROMIUM, [
    "--no-sandbox", "--kiosk", "--start-fullscreen", `--window-size=${W},${H}`, "--window-position=0,0", "--force-device-scale-factor=1",
    "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check", "--disable-infobars", "--disable-dev-shm-usage",
    "--disable-features=Translate,MediaRouter,InfiniteSessionRestore", "--disable-session-crashed-bubble", "--hide-scrollbars",
    "--use-fake-ui-for-media-stream", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--metrics-recording-only", `--user-data-dir=${path.join(dir, "profile")}`, "--password-store=basic", url,
  ], { env: { PULSE_SINK: SINK } })
}

const teeEscape = (s) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\[/g, "\\[").replace(/\]/g, "\\]")

function ffmpeg(dir, segment, job) {
  const outs = []
  // MPEG-TS survives a hard stop (power cut, crash) up to the last second written, and pieces join cleanly; the replay is made MP4 at the end
  if (job.record) outs.push(`[f=mpegts]${path.join(dir, `rec-${String(segment).padStart(3, "0")}.ts`)}`)
  if (job.hls) outs.push(`[f=hls:hls_time=2:hls_list_size=8:hls_flags=delete_segments+independent_segments+temp_file:hls_segment_filename=${path.join(dir, "hls", `a${job.attempt}s${segment}-%05d.ts`)}]${path.join(dir, "hls", "index.m3u8")}`)
  for (const o of job.outputs ?? []) outs.push(`[f=flv:onfail=ignore]${teeEscape(o)}`)
  const gop = String(FPS * 2)
  const args = [
    "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1",
    "-thread_queue_size", "1024", "-f", "x11grab", "-draw_mouse", "0", "-video_size", `${W}x${H}`, "-framerate", String(FPS), "-i", `${DISPLAY}.0+0,0`,
    "-thread_queue_size", "1024", "-f", "pulse", "-i", `${SINK}.monitor`,
    "-map", "0:v", "-map", "1:a",
    // tee: the MP4 recording needs the codec headers up front (global_header); the live pieces and RTMP keep them in-band too
    "-flags", "+global_header", "-c:v", "libx264", "-preset", PRESET, "-tune", "zerolatency", "-pix_fmt", "yuv420p", "-x264-params", "repeat-headers=1",
    "-b:v", `${VKBPS}k`, "-maxrate", `${VKBPS}k`, "-bufsize", `${VKBPS * 2}k`, "-g", gop, "-keyint_min", gop, "-sc_threshold", "0",
    "-c:a", "aac", "-b:a", `${AKBPS}k`, "-ar", "48000", "-ac", "2",
    "-f", "tee", "-use_fifo", "1", outs.join("|"),
  ]
  const p = run("ffmpeg", args, { stdio: ["pipe", "pipe", "pipe"], label: "ffmpeg" })
  p.progressSeconds = 0
  p.stdout.on("data", (d) => {
    const m = /out_time_us=(\d+)/.exec(String(d))
    if (m) p.progressSeconds = Number(m[1]) / 1e6
  })
  return p
}

async function stopProcess(p, graceful, ms = 15_000) {
  if (!p || p.exitCode !== null || p.signalCode) return
  const done = new Promise((r) => p.once("exit", r))
  if (graceful && p.stdin?.writable) p.stdin.write("q")
  else p.kill("SIGTERM")
  if (await Promise.race([done.then(() => true), sleep(ms).then(() => false)])) return
  p.kill("SIGINT")
  if (await Promise.race([done.then(() => true), sleep(5000).then(() => false)])) return
  p.kill("SIGKILL")
  await done
}

// HLS: segments first, then the playlist that names them; links signed by MAJH in batches
function hlsUploader(job, dir) {
  const uploaded = new Set()
  const links = new Map() // name -> { url, until }
  let playlistMtime = 0, live = false, stopped = false, busy = false
  async function sign(names) {
    const need = names.filter((n) => !(links.get(n)?.until > Date.now()))
    if (!need.length) return
    const r = await api("sign", { job: job.id, op: "hls", names: need })
    if (!r.ok) throw new Error(`sign hls: ${r.reason}`)
    for (const [n, url] of Object.entries(r.urls)) links.set(n, { url, until: Date.now() + 25 * 60_000 })
  }
  async function tick() {
    if (busy || stopped) return
    busy = true
    try {
      const hd = path.join(dir, "hls")
      const files = (await readdir(hd).catch(() => [])).filter((f) => f.endsWith(".ts") && !uploaded.has(f)).sort()
      if (files.length) {
        await sign([...files, "index.m3u8"])
        for (const f of files) {
          const buf = await readFile(path.join(hd, f)).catch(() => null)
          if (!buf) continue
          await putBuffer(links.get(f).url, buf)
          uploaded.add(f)
        }
      }
      const pl = path.join(hd, "index.m3u8")
      const st = await stat(pl).catch(() => null)
      if (st && st.mtimeMs !== playlistMtime) {
        const text = await readFile(pl, "utf8")
        const refs = text.split("\n").filter((l) => l.trim() && !l.startsWith("#"))
        if (refs.every((r) => uploaded.has(path.basename(r.trim())))) {
          const rewritten = text.split("\n").map((l) => (l.trim() && !l.startsWith("#") ? path.basename(l.trim()) : l)).join("\n")
          await sign(["index.m3u8"])
          await putBuffer(links.get("index.m3u8").url, Buffer.from(rewritten))
          playlistMtime = st.mtimeMs
          live = true
        }
      }
    } catch (err) { log("[hls]", err.message) } finally { busy = false }
  }
  const timer = setInterval(tick, 1000)
  return { get live() { return live }, get count() { return uploaded.size }, stop() { stopped = true; clearInterval(timer) } }
}

async function uploadRecording(job, file, report) {
  const size = (await stat(file)).size
  const parts = Math.ceil(size / PART)
  const start = await api("sign", { job: job.id, op: "upload_start" })
  if (!start.ok) throw new Error(`upload start: ${start.reason}`)
  const uploadId = start.upload_id
  const done = []
  const fh = await open(file, "r")
  try {
    for (let first = 1; first <= parts; first += 20) {
      const nums = Array.from({ length: Math.min(20, parts - first + 1) }, (_, i) => first + i)
      const signed = await api("sign", { job: job.id, op: "upload_part", upload_id: uploadId, parts: nums })
      if (!signed.ok) throw new Error(`upload part links: ${signed.reason}`)
      for (const n of nums) {
        const len = Math.min(PART, size - (n - 1) * PART)
        const buf = Buffer.alloc(len)
        await fh.read(buf, 0, len, (n - 1) * PART)
        const etag = await putBuffer(signed.urls[String(n)], buf)
        if (!etag) throw new Error(`storage gave no tag for part ${n}`)
        done.push({ n, etag })
        await report(Math.round((n / parts) * 100))
      }
    }
  } catch (err) {
    await api("sign", { job: job.id, op: "upload_abort", upload_id: uploadId }).catch(() => {})
    throw err
  } finally { await fh.close() }
  const fin = await api("sign", { job: job.id, op: "upload_complete", upload_id: uploadId, parts: done })
  if (!fin.ok) throw new Error(`upload complete: ${fin.reason}`)
  if (Number(fin.bytes) !== size) throw new Error(`storage holds ${fin.bytes} bytes, the recording is ${size}`)
  return size
}

async function probeSeconds(file) {
  try { return Number((await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).trim()) || 0 } catch { return 0 }
}

let current = null // { job, stop(), abandon() }

async function runJob(job) {
  if (new URL(job.url).origin !== new URL(MAJH_URL).origin) throw new Error(`refusing a page outside ${MAJH_URL}`)
  const dir = path.join(WORK, job.id)
  await rm(dir, { recursive: true, force: true })
  await mkdir(path.join(dir, "hls"), { recursive: true })
  log(`job ${job.id}: ${job.kind}${job.resumed ? " (resumed)" : ""}, ${job.outputs.length} destination(s), up to ${Math.round(job.max_seconds / 60)} min`)

  let stopRequested = false, abandoned = false, segment = 0, restarts = 0, elapsedBefore = 0
  const started = Date.now()
  let browser = chromium(job.url, dir)
  await sleep(6000) // let the page load before the first frame is recorded
  let ff = ffmpeg(dir, segment, job)
  const hls = job.hls ? hlsUploader(job, dir) : null
  current = { job, stop: () => { stopRequested = true }, abandon: () => { abandoned = true; stopRequested = true } }

  const seconds = () => elapsedBefore + (ff?.progressSeconds ?? 0)
  const state = () => (job.kind === "broadcast" && ff?.progressSeconds > 2 ? "live" : "recording")
  const progress = (extra = {}) => ({ seconds: Math.round(seconds()), outputs: job.outputs.length, hls: !!hls?.live, hls_segments: hls?.count ?? 0, restarts, ...extra })

  // heartbeat: progress in, stop out; a job taken away (revoked, moved) is abandoned without upload
  const beat = setInterval(async () => {
    try {
      const r = await api("heartbeat", { job: job.id, state: state(), progress: progress() })
      if (r.ok && r.stop) stopRequested = true
      if (!r.ok && r.reason === "not_yours") { log(`job ${job.id}: no longer this recorder's; stopping without saving`); abandoned = true; stopRequested = true }
    } catch (err) { log("[heartbeat]", err.message) }
  }, 5000)

  try {
    while (!stopRequested) {
      await sleep(1000)
      if ((Date.now() - started) / 1000 >= job.max_seconds) { log(`job ${job.id}: reached its length`); break }
      if (browser.exitCode !== null || browser.signalCode) { log("Chromium closed; opening the page again"); browser = chromium(job.url, dir) }
      if (ff.exitCode !== null || ff.signalCode) {
        restarts++
        if (restarts > 20) throw new Error("ffmpeg kept stopping")
        elapsedBefore += ff.progressSeconds
        segment++
        log(`ffmpeg stopped; starting again (segment ${segment})`)
        ff = ffmpeg(dir, segment, job)
      }
    }
  } finally {
    clearInterval(beat)
    await stopProcess(ff, true)
    hls?.stop()
    await stopProcess(browser, false, 5000)
  }
  if (abandoned) { await rm(dir, { recursive: true, force: true }); current = null; return null }

  // the recording: segments joined into one file that starts playing at once
  let result = { recorded: false, seconds: Math.round(seconds()), outputs: job.outputs.length, restarts }
  if (job.record) {
    const segs = (await readdir(dir)).filter((f) => /^rec-\d+\.ts$/.test(f)).sort()
    const sizes = await Promise.all(segs.map(async (f) => (await stat(path.join(dir, f))).size))
    const good = segs.filter((_, i) => sizes[i] > 1024)
    if (good.length) {
      const final = path.join(dir, "final.mp4")
      await writeFile(path.join(dir, "list.txt"), good.map((f) => `file '${path.join(dir, f)}'`).join("\n"))
      await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
        "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", final])
      const secs = await probeSeconds(final)
      const poster = path.join(dir, "poster.jpg")
      await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(Math.max(0, Math.min(30, secs / 2))), "-i", final, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", poster]).catch(() => {})
      const report = async (pct) => { await api("heartbeat", { job: job.id, state: "uploading", progress: progress({ uploaded_pct: pct }) }).catch(() => {}) }
      await report(0)
      const bytes = await uploadRecording(job, final, report)
      if (existsSync(poster)) {
        const p = await api("sign", { job: job.id, op: "poster" })
        if (p.ok) await putBuffer(p.url, await readFile(poster)).catch((e) => log("[poster]", e.message))
      }
      result = { ...result, recorded: true, bytes, seconds: Math.round(secs || result.seconds) }
    }
  }
  await rm(dir, { recursive: true, force: true })
  current = null
  return result
}

// ------------------------------------------------------------------ main loop
let shuttingDown = false
async function main() {
  await mkdir(WORK, { recursive: true })
  await startDisplayAndSound()
  log(`MAJH Recorder ${VERSION} "${NAME}" working for ${MAJH_URL}`)
  const host = { os: `${os.type()} ${os.release()}`, arch: os.arch(), cpus: os.cpus().length, memory_gb: Math.round(os.totalmem() / 2 ** 30), name: NAME, size: `${W}x${H}@${FPS}` }
  let quietLogged = false
  while (!shuttingDown) {
    let job = null
    try {
      const r = await api("claim", { version: VERSION, host })
      if (!r.ok) { log("claim refused:", r.reason); await sleep(30_000); continue }
      job = r.job
      if (!job) { if (!quietLogged) { log(r.paused ? "MAJH Recorder is switched off on the switchboard; waiting." : "online; waiting for work"); quietLogged = true } await sleep(POLL_MS); continue }
      quietLogged = false
    } catch (err) {
      log("can't reach MAJH:", err.message)
      if (err.fatal) await sleep(60_000); else await sleep(10_000)
      continue
    }
    try {
      const result = await runJob(job)
      if (result) {
        const f = await api("finish", { job: job.id, ok: true, result })
        log(`job ${job.id}: finished (${f.status ?? f.reason})${f.media_id ? `, media ${f.media_id}` : ""}`)
      }
    } catch (err) {
      log(`job ${job.id}: failed: ${err.message}`)
      current = null
      await api("finish", { job: job.id, ok: false, result: {}, error: err.message }).catch(() => {})
    }
  }
}

async function shutdown(sig) {
  if (shuttingDown) return
  shuttingDown = true
  log(`${sig}: stopping`)
  // a broadcast is left for the queue (it resumes on the next recorder online); a page recording is saved first
  if (current) { if (current.job.kind === "broadcast") current.abandon(); else current.stop() }
  for (let i = 0; i < 170 && current; i++) await sleep(1000)
  for (const p of children) p.kill("SIGTERM")
  process.exit(0)
}
process.on("SIGTERM", () => void shutdown("SIGTERM"))
process.on("SIGINT", () => void shutdown("SIGINT"))

main().catch((err) => { console.error(err); process.exit(1) })
