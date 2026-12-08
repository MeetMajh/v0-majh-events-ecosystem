import "server-only"
import { createHmac } from "node:crypto"
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js"

/**
 * An API key acts as the person who created it (Option 1, 2026-12-08).
 *
 * After the key is validated, the server signs a short-lived Supabase access token for the key's
 * creator and queries with it. Every row-level policy and capability check then applies exactly as
 * it does in the dashboard: a key can never do more than its creator can, every write is
 * attributable to a real person, and a key stops working the moment its creator leaves the
 * business. No service-role access is handed to API callers.
 *
 * Needs SUPABASE_JWT_SECRET (Supabase → Project Settings → API → JWT secret) in the server
 * environment. Without it the API answers with a clear error rather than falling back to wider access.
 */
const TOKEN_SECONDS = 300

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")
}

export function apiTokensConfigured(): boolean {
  return !!process.env.SUPABASE_JWT_SECRET && !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
}

export function mintKeyToken(userId: string, apiKeyId: string, scopes: string[]): string {
  const secret = process.env.SUPABASE_JWT_SECRET
  if (!secret) throw new Error("SUPABASE_JWT_SECRET is not set")
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: "HS256", typ: "JWT" }
  const payload = {
    aud: "authenticated",
    role: "authenticated",
    sub: userId,
    iat: now,
    exp: now + TOKEN_SECONDS,
    iss: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`,
    is_anonymous: false,
    app_metadata: { provider: "api_key", api_key_id: apiKeyId, scopes },
    user_metadata: {},
  }
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`
  const sig = b64url(createHmac("sha256", secret).update(body).digest())
  return `${body}.${sig}`
}

/** A database client that acts as the key's creator for this one request. */
export function clientForKey(userId: string, apiKeyId: string, scopes: string[]): SupabaseClient {
  const token = mintKeyToken(userId, apiKeyId, scopes)
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
