import "server-only"
import { createHmac, timingSafeEqual } from "crypto"

/*
  The key that lets LiveKit's recorder (web egress) open one Studio stream's recording page,
  /overlay/studio/stream/<session>?key=..., even when the stream is private. It is an HMAC of the session id with our
  LiveKit secret: no new secret, nothing stored, and it only ever opens that one stream, watch-only and hidden.
*/
export function recorderKey(sessionId: string): string {
  const secret = (process.env.LIVEKIT_API_SECRET ?? "").trim()
  if (!secret) throw new Error("LiveKit is not configured")
  return createHmac("sha256", secret).update(`recorder:${sessionId}`).digest("hex")
}

export function isRecorderKey(sessionId: string, key: string | null | undefined): boolean {
  if (!key || !/^[0-9a-f]{64}$/.test(key)) return false
  try {
    return timingSafeEqual(Buffer.from(recorderKey(sessionId), "hex"), Buffer.from(key, "hex"))
  } catch {
    return false
  }
}
