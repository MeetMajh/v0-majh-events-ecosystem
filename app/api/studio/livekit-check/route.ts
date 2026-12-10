import { NextResponse } from "next/server"
import { RoomServiceClient } from "livekit-server-sdk"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  Platform admins only: is this deployment's LiveKit set up correctly?

  Checks, from the server, that NEXT_PUBLIC_LIVEKIT_URL is a usable address and that
  LIVEKIT_API_KEY / LIVEKIT_API_SECRET belong to that same LiveKit project (it lists rooms with
  them). Reports the address's host and the key's first characters only; never the secret.
*/
export async function GET() {
  const supabase = await createClient()
  const { data: isAdmin } = await supabase.rpc("is_platform_admin")
  if (!isAdmin) {
    return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  }

  const rawUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? ""
  const key = process.env.LIVEKIT_API_KEY ?? ""
  const secret = process.env.LIVEKIT_API_SECRET ?? ""
  const problems: string[] = []

  let host: string | null = null
  let httpUrl: string | null = null
  try {
    const u = new URL(rawUrl.trim())
    host = u.host
    if (!["wss:", "ws:", "https:", "http:"].includes(u.protocol)) {
      problems.push(`NEXT_PUBLIC_LIVEKIT_URL starts with "${u.protocol}"; it should start with wss://`)
    } else if (u.protocol !== "wss:") {
      problems.push(`NEXT_PUBLIC_LIVEKIT_URL should start with wss:// (it starts with ${u.protocol}//)`)
    }
    if (u.pathname && u.pathname !== "/") {
      problems.push(`NEXT_PUBLIC_LIVEKIT_URL should be just the address, with nothing after the host (found "${u.pathname}")`)
    }
    if (rawUrl !== rawUrl.trim()) problems.push("NEXT_PUBLIC_LIVEKIT_URL has spaces or a line break around it")
    httpUrl = `https://${u.host}`
  } catch {
    problems.push(rawUrl ? "NEXT_PUBLIC_LIVEKIT_URL is not a valid address" : "NEXT_PUBLIC_LIVEKIT_URL is not set")
  }
  if (!key) problems.push("LIVEKIT_API_KEY is not set")
  if (!secret) problems.push("LIVEKIT_API_SECRET is not set")
  if (key !== key.trim() || secret !== secret.trim()) problems.push("The LiveKit key or secret has spaces or a line break around it")

  let reachable: boolean | null = null
  let keysMatch: boolean | null = null
  let detail: string | null = null
  if (httpUrl && key && secret) {
    try {
      const svc = new RoomServiceClient(httpUrl, key.trim(), secret.trim())
      const rooms = await Promise.race([
        svc.listRooms(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out after 8 seconds")), 8000)),
      ])
      reachable = true
      keysMatch = true
      detail = `${rooms.length} room(s) open now`
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      detail = msg
      if (/401|unauthori|invalid.*(key|token)|signature/i.test(msg)) {
        reachable = true
        keysMatch = false
        problems.push("The address answers, but the API key and secret are not from this LiveKit project")
      } else {
        reachable = false
        problems.push(`Could not reach LiveKit at ${host}: ${msg}`)
      }
    }
  }

  return NextResponse.json({
    ok: problems.length === 0,
    host,
    key_starts_with: key ? key.trim().slice(0, 4) : null,
    reachable,
    keys_match: keysMatch,
    detail,
    problems,
  })
}
