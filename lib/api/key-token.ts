import "server-only"
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/server"

/**
 * An API key acts as the person who created it (Option 1, 2026-12-08).
 *
 * After the key is validated, the server opens a real Supabase session for the key's creator and
 * queries with it. Every row-level policy and capability check then applies exactly as it does in
 * the dashboard: a key can never do more than its creator can, every write is attributable to a
 * real person, and a key stops working the moment its creator leaves the business. No service-role
 * access is handed to API callers.
 *
 * How the session is opened: the admin API makes a one-time sign-in link for the creator
 * (generateLink - nothing is emailed) and the server exchanges its hashed token for a session
 * (verifyOtp). Supabase signs that access token with the project's own signing keys, so no JWT
 * secret is needed (the legacy HS256 secret is revoked on this project). Sessions are cached per
 * creator until a minute before they expire, so a busy key does not open a session per request.
 */
const EARLY_REFRESH_SECONDS = 60

interface CachedSession {
  accessToken: string
  expiresAt: number // unix seconds
}

const sessions = new Map<string, CachedSession>()
const pending = new Map<string, Promise<CachedSession>>()

export function apiTokensConfigured(): boolean {
  return !!process.env.SUPABASE_SERVICE_ROLE_KEY && !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
         !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
}

function anonClient(): SupabaseClient {
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

async function openSession(userId: string): Promise<CachedSession> {
  const admin = createAdminClient()
  const { data: found, error: userError } = await admin.auth.admin.getUserById(userId)
  if (userError || !found?.user) throw new Error("The key's creator could not be found")
  const user = found.user
  if (!user.email) throw new Error("The key's creator has no email address to open a session with")
  if ((user as { banned_until?: string | null }).banned_until &&
      new Date((user as { banned_until: string }).banned_until) > new Date()) {
    throw new Error("The key's creator is suspended")
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email })
  const hashed = link?.properties?.hashed_token
  if (linkError || !hashed) throw new Error("Could not open a session for the key's creator")

  const { data: verified, error: verifyError } = await anonClient().auth.verifyOtp({ token_hash: hashed, type: "magiclink" })
  const session = verified?.session
  if (verifyError || !session?.access_token) throw new Error("Could not open a session for the key's creator")
  if (session.user?.id !== userId) throw new Error("Session opened for the wrong person")

  const expiresAt = session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600)
  return { accessToken: session.access_token, expiresAt }
}

/** A valid access token for this person, reusing a cached session while it has time left. */
export async function accessTokenFor(userId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const cached = sessions.get(userId)
  if (cached && cached.expiresAt - EARLY_REFRESH_SECONDS > now) return cached.accessToken

  // One session at a time per creator, even under concurrent requests.
  let inflight = pending.get(userId)
  if (!inflight) {
    inflight = openSession(userId).finally(() => pending.delete(userId))
    pending.set(userId, inflight)
  }
  const fresh = await inflight
  sessions.set(userId, fresh)
  return fresh.accessToken
}

/** Forget a creator's cached session (e.g. when they leave the business or a request is refused). */
export function forgetSession(userId: string) {
  sessions.delete(userId)
}

/** A database client that acts as the key's creator for this one request. */
export async function clientForKey(userId: string): Promise<SupabaseClient> {
  const token = await accessTokenFor(userId)
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
