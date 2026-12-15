import "server-only"
import { createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto"

/*
  MAJH's own Discord app (founder decision 2026-12-14). Keys live only in Vercel environment variables, set by the
  founder in the Vercel dashboard: DISCORD_APPLICATION_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN, DISCORD_CLIENT_SECRET.
  Without them the bridge reports "not set up" and a pasted channel webhook still mirrors announcements.
*/

export const DISCORD_API = "https://discord.com/api/v10"

// a pasted value may carry spaces, line breaks or quotes; none of them belong in a key
const envValue = (name: string) => process.env[name]?.replace(/^[\s"']+|[\s"']+$/g, "") || undefined

export function discordConfig() {
  const appId = envValue("DISCORD_APPLICATION_ID")
  const publicKey = envValue("DISCORD_PUBLIC_KEY")?.toLowerCase()
  const botToken = envValue("DISCORD_BOT_TOKEN")
  const clientSecret = envValue("DISCORD_CLIENT_SECRET")
  // names only (never values), so an organizer can see which key is missing
  const missing = Object.entries({ DISCORD_APPLICATION_ID: appId, DISCORD_PUBLIC_KEY: publicKey, DISCORD_BOT_TOKEN: botToken, DISCORD_CLIENT_SECRET: clientSecret })
    .filter(([, v]) => !v).map(([k]) => k)
  return { appId, publicKey, botToken, clientSecret, missing, ready: missing.length === 0 }
}

export function siteOrigin(fallback?: string) {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || fallback || "https://www.majhevents.com").replace(/\/$/, "")
}

// The bot's permissions in a server: view, send, embed, history, create private threads, send in threads, manage threads, use commands
// bits 10, 11, 14, 16, 31, 34, 36, 38 summed (computed once: 2^10 + 2^11 + 2^14 + 2^16 + 2^31 + 2^34 + 2^36 + 2^38)
export const BOT_PERMISSIONS = "362924821504"
// Gateway intents: GUILDS, GUILD_MESSAGES, MESSAGE_CONTENT (ticket threads only are read)
export const GATEWAY_INTENTS = (1 << 0) | (1 << 9) | (1 << 15)

/* A call to Discord's API as the MAJH bot. Retries once on a rate limit, waiting what Discord asks. */
export async function discordApi<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { botToken } = discordConfig()
  if (!botToken) throw new Error("The MAJH Discord app is not set up (DISCORD_BOT_TOKEN missing).")
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${DISCORD_API}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json", "User-Agent": "MAJHEventsBot (https://www.majhevents.com, 1.0)" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    })
    if (res.status === 429 && attempt === 0) {
      const j = await res.json().catch(() => ({ retry_after: 1 }))
      await new Promise((r) => setTimeout(r, Math.min(10, Number(j.retry_after ?? 1)) * 1000 + 100))
      continue
    }
    if (res.status === 204) return undefined as T
    const text = await res.text()
    if (!res.ok) throw new Error(`Discord ${res.status} on ${path}: ${text.slice(0, 300)}`)
    return (text ? JSON.parse(text) : undefined) as T
  }
  throw new Error(`Discord rate limit on ${path}`)
}

/* Post through a pasted channel webhook (mirror without the app). */
export async function postWebhook(url: string, body: Record<string, unknown>) {
  const res = await fetch(`${url}?wait=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`Webhook ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

/* Discord signs every interaction; we refuse anything it did not sign. */
export function verifyDiscordRequest(rawBody: string, signature: string | null, timestamp: string | null): boolean {
  const { publicKey } = discordConfig()
  if (!publicKey || !signature || !timestamp) return false
  try {
    const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "hex")]), format: "der", type: "spki" })
    return verify(null, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, "hex"))
  } catch {
    return false
  }
}

/* Signed, expiring state for the Discord sign-in round trip (link an account, add the bot to a server). */
export type OAuthState = { mode: "link" | "install"; uid: string; t?: string; back?: string; exp: number }
export function signState(s: Omit<OAuthState, "exp">): string {
  const { clientSecret } = discordConfig()
  const body = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + 10 * 60 * 1000 })).toString("base64url")
  const mac = createHmac("sha256", clientSecret ?? "").update(body).digest("base64url")
  return `${body}.${mac}`
}
export function readState(state: string | null): OAuthState | null {
  const { clientSecret } = discordConfig()
  if (!state || !clientSecret) return null
  const [body, mac] = state.split(".")
  if (!body || !mac) return null
  const want = createHmac("sha256", clientSecret).update(body).digest()
  const got = Buffer.from(mac, "base64url")
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  const s = JSON.parse(Buffer.from(body, "base64url").toString()) as OAuthState
  return s.exp > Date.now() ? s : null
}

export function oauthRedirectUri(origin?: string) {
  return `${siteOrigin(origin)}/api/discord/oauth/callback`
}

/* The slash commands MAJH offers in every server: the open queue (138) and the tournament bridge (172), registered as one set. */
export async function commandSet() {
  const { createAdminClient } = await import("@/lib/supabase/server")
  const { data } = await createAdminClient().rpc("queue_counts")
  const choices = ((data as { slug: string; name: string }[] | null) ?? []).slice(0, 25).map((g) => ({ name: g.name, value: g.slug }))
  return [
    { name: "spar", description: "Find a casual 1v1 on MAJH (unranked, no prizes): opens the queue for your game",
      options: [{ type: 3, name: "game", description: "Which game", required: true, ...(choices.length ? { choices } : {}) }] },
    { name: "queue", description: "How many players are waiting and playing on MAJH right now" },
    { name: "announce", description: "Announce to this server's MAJH tournament (organizers and TOs)", options: [{ type: 3, name: "message", description: "What to announce", required: true, max_length: 1800 }] },
    { name: "ticket", description: "Ask the tournament staff for help (opens a ticket on MAJH)", options: [{ type: 3, name: "message", description: "What's wrong?", required: true, max_length: 1800 }] },
    { name: "checkin", description: "Check in to this server's MAJH tournament" },
    { name: "standings", description: "Current standings of this server's MAJH tournament",
      options: [{ type: 5, name: "share", description: "Post it for everyone in this channel (default: only you see it)", required: false }] },
    { name: "majh-link", description: "Connect your Discord to your MAJH account" },
  ]
}
export async function registerCommands() {
  const { appId } = discordConfig()
  if (!appId) throw new Error("DISCORD_APPLICATION_ID is not set")
  return discordApi<{ name: string }[]>(`/applications/${appId}/commands`, { method: "PUT", body: await commandSet() })
}
