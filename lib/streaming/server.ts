import "server-only"
import { createHmac } from "crypto"
import type { NextRequest } from "next/server"

/*
  Server helpers for the stream engagement routes.

  viewerIpHash: a salted hash of the caller's address, rotated daily. The database uses it only to
  stop one address opening more than 20 viewer sessions on a stream per hour (migration 134). The
  address itself is never stored. The salt is STREAM_VIEW_SALT if set, otherwise the service-role
  key (a server-only secret), so the hash can't be reversed by anyone without server access.
*/
export function viewerIpHash(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for")
  const ip = (forwarded?.split(",")[0] || request.headers.get("x-real-ip") || "").trim()
  const salt = process.env.STREAM_VIEW_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!ip || !salt) return null
  const day = new Date().toISOString().slice(0, 10)
  return createHmac("sha256", salt).update(`${day}|${ip}`).digest("hex").slice(0, 32)
}
