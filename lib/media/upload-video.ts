"use client"

/*
  Upload a video into the media library from the browser: ask MAJH for a one-time Mux address
  (/api/media/video-upload), then send the file straight to Mux with progress. Any size the browser can hold;
  the video shows as "processing" on its page until Mux finishes (usually a minute or two).
*/
export type VideoMeta = {
  title: string
  description?: string
  media_type?: "clip" | "highlight" | "vod" | "full_match" | "tutorial" | "video"
  category?: string
  visibility?: "public" | "unlisted" | "private"
  game_id?: string | null
  scheduled_live_at?: string | null
  /** The studio stream this recording is the replay of (device recording when the cloud recorder couldn't run). */
  stream_id?: string | null
}

export async function uploadVideo(file: Blob, meta: VideoMeta, onProgress?: (percent: number) => void): Promise<{ mediaId: string; mediaUrl: string }> {
  const res = await fetch("/api/media/video-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(meta),
  })
  const start = await res.json().catch(() => ({}))
  if (!res.ok || !start.uploadUrl) throw new Error(start.error || "Couldn't start the upload.")

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", start.uploadUrl)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload stopped (${xhr.status}). Try again.`)))
    xhr.onerror = () => reject(new Error("The connection dropped during the upload. Try again."))
    xhr.send(file)
  })
  onProgress?.(100)
  return { mediaId: start.mediaId, mediaUrl: start.mediaUrl }
}

/*
  Recording size: browsers record at whatever bitrate they like (an hour came to 732 MB on 2026-12-17). These keep a
  1080p game or camera recording sharp at about 1.1 GB per hour of VP9 at most, usually far less, and audio at 128 kbps.
  Mux re-encodes everything and bills by the minute, so a smaller file only means a faster, cheaper upload for the person.
*/
export const RECORDER_OPTIONS = { videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 }

/** The best recording format this browser can make (Safari records MP4, Chrome and Firefox WebM). */
export function recorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined
  for (const t of ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"]) {
    if (MediaRecorder.isTypeSupported(t)) return t
  }
  return undefined
}
