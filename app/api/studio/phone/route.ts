import { randomBytes } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { AccessToken, TrackSource } from "livekit-server-sdk"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { siteOrigin } from "@/lib/discord/core"

export const dynamic = "force-dynamic"

/*
  "Use my phone as a camera" (migration 181, public.studio_phone_links).

    POST { action: "create" }            signed in: a new link for this Studio (older ones stop working); 12 hours
    POST { action: "revoke", token }     signed in, owner: the link stops working and the phone disconnects
    POST { action: "token", token, role: "phone" | "studio" }
         phone  - no sign-in (the link is the key): may SEND camera and microphone to the relay room, sees nothing
         studio - signed in, the link's owner: may WATCH the relay room, sends nothing, hidden
    GET  ?token=                          the phone page's check: is the link valid, whose Studio, until when

  The relay room is `phonecam-<token>`. The Studio takes the phone's video from it and uses it as its camera, so going
  live, recording and clips work exactly as with any camera. The link is the only key, so it is long (32 bytes),
  expires, and is replaced each time a new one is made.
*/

const room = (token: string) => `phonecam-${token}`
const valid = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{30,80}$/.test(token)

async function liveLink(token: string) {
  const { data } = await createAdminClient().from("studio_phone_links")
    .select("token, user_id, expires_at, revoked_at").eq("token", token).maybeSingle()
  if (!data) return { ok: false as const, reason: "This camera link doesn't exist. Make a new one in MAJH Studio." }
  if (data.revoked_at) return { ok: false as const, reason: "This camera link was replaced or turned off. Scan the new code in MAJH Studio." }
  if (Date.parse(data.expires_at) < Date.now()) return { ok: false as const, reason: "This camera link has expired (links last 12 hours). Make a new one in MAJH Studio." }
  return { ok: true as const, link: data }
}

function livekit() {
  const apiKey = process.env.LIVEKIT_API_KEY
  const apiSecret = process.env.LIVEKIT_API_SECRET
  const url = process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL
  return apiKey && apiSecret && url ? { apiKey, apiSecret, url } : null
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")
  if (!valid(token)) return NextResponse.json({ ok: false, reason: "This isn't a MAJH camera link." }, { status: 400 })
  const r = await liveLink(token)
  if (!r.ok) return NextResponse.json(r, { status: 410 })
  const { data: p } = await createAdminClient().from("profiles").select("display_name, first_name, username").eq("id", r.link.user_id).maybeSingle()
  const owner = p?.display_name || p?.first_name || p?.username || "a MAJH creator"
  return NextResponse.json({ ok: true, owner, expiresAt: r.link.expires_at })
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { action?: string; token?: string; role?: string }
  const admin = createAdminClient()

  if (body.action === "create" || body.action === "revoke") {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ ok: false, reason: "Sign in to MAJH Studio first." }, { status: 401 })

    if (body.action === "revoke") {
      if (!valid(body.token)) return NextResponse.json({ ok: false, reason: "Which link?" }, { status: 400 })
      await admin.from("studio_phone_links").update({ revoked_at: new Date().toISOString() }).eq("token", body.token).eq("user_id", user.id)
      return NextResponse.json({ ok: true })
    }

    // one phone link at a time: older ones stop working
    await admin.from("studio_phone_links").update({ revoked_at: new Date().toISOString() }).eq("user_id", user.id).is("revoked_at", null)
    const token = randomBytes(32).toString("base64url")
    const { data, error } = await admin.from("studio_phone_links").insert({ token, user_id: user.id }).select("expires_at").single()
    if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 500 })
    const origin = siteOrigin(new URL(request.url).origin)
    return NextResponse.json({ ok: true, token, url: `${origin}/studio/camera/${token}`, expiresAt: data.expires_at })
  }

  if (body.action === "token") {
    if (!valid(body.token)) return NextResponse.json({ ok: false, reason: "This isn't a MAJH camera link." }, { status: 400 })
    const r = await liveLink(body.token)
    if (!r.ok) return NextResponse.json(r, { status: 410 })
    const lk = livekit()
    if (!lk) return NextResponse.json({ ok: false, reason: "Video isn't set up on the server (LiveKit address or keys missing)." }, { status: 503 })

    if (body.role === "phone") {
      const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity: `phone-${body.token.slice(0, 10)}`, name: "Phone camera", ttl: "12h" })
      at.addGrant({
        room: room(body.token), roomJoin: true, canPublish: true,
        canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE], canPublishData: false, canSubscribe: false,
      })
      await admin.from("studio_phone_links").update({ phone_seen_at: new Date().toISOString() }).eq("token", body.token)
      return NextResponse.json({ ok: true, token: await at.toJwt(), url: lk.url })
    }

    if (body.role === "studio") {
      const supabase = await createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || user.id !== r.link.user_id) return NextResponse.json({ ok: false, reason: "Only the Studio that made this link can use it." }, { status: 403 })
      const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity: `studio-${user.id}`, name: "Studio", ttl: "12h" })
      at.addGrant({ room: room(body.token), roomJoin: true, canPublish: false, canPublishData: false, canSubscribe: true, hidden: true })
      return NextResponse.json({ ok: true, token: await at.toJwt(), url: lk.url })
    }
  }

  return NextResponse.json({ ok: false, reason: "Unknown request." }, { status: 400 })
}
