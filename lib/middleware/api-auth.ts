import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/server"
import { apiTokensConfigured, clientForKey, forgetSession } from "@/lib/api/key-token"

export interface ApiAuthResult {
  valid: boolean
  tenant_id: string
  api_key_id: string
  environment: "test" | "live"
  scopes: string[]
  /** The user who created the key: accountable for what it does (migration 104). */
  created_by?: string | null
  /**
   * The database as the key's creator, through a real session for them (lib/api/key-token.ts). Use this for every query in a v1
   * route: row-level policies apply exactly as in the dashboard.
   */
  db?: SupabaseClient
  /** HTTP status to answer when invalid (401 bad key, 403 creator gone, 503 not configured). */
  status?: number
  error?: string
}

/**
 * Validates an API key from the Authorization header
 * Returns tenant context for the request
 */
export async function validateApiKey(req: Request): Promise<ApiAuthResult> {
  const authHeader = req.headers.get("authorization")
  
  if (!authHeader) {
    return {
      valid: false,
      tenant_id: "",
      api_key_id: "",
      environment: "test",
      scopes: [],
      error: "Missing Authorization header. Use: Authorization: Bearer sk_live_xxx",
    }
  }

  const key = authHeader.replace("Bearer ", "").trim()
  
  if (!key.startsWith("sk_live_") && !key.startsWith("sk_test_")) {
    return {
      valid: false,
      tenant_id: "",
      api_key_id: "",
      environment: "test",
      scopes: [],
      error: "Invalid API key format. Keys must start with sk_live_ or sk_test_",
    }
  }

  if (!apiTokensConfigured()) {
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 503,
             error: "The API is not configured on this server (Supabase URL or keys are missing)." }
  }

  // Validation only (the key itself is the credential); everything after runs as the key's creator.
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("validate_api_key", { p_key: key })

  if (error) {
    console.error("[API Auth] Validation error:", error)
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 500,
             error: "Failed to validate API key" }
  }

  if (!data?.valid) {
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 401,
             error: data?.error || "Invalid or expired API key" }
  }

  if (!data.created_by) {
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 403,
             error: "This key has no creator on record; create a new key from the dashboard." }
  }

  // The creator must still belong to the key's business (kept in step with core.memberships, 109).
  const { data: member } = await admin
    .from("tenant_memberships")
    .select("user_id")
    .eq("tenant_id", data.tenant_id)
    .eq("user_id", data.created_by)
    .maybeSingle()
  if (!member) {
    forgetSession(data.created_by)
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 403,
             error: "The person who created this key no longer belongs to the business; create a new key." }
  }

  const scopes: string[] = data.scopes || ["read", "write"]
  let db: SupabaseClient
  try {
    db = await clientForKey(data.created_by)
  } catch (e) {
    console.error("[API Auth] Could not act as the key's creator:", e)
    return { valid: false, tenant_id: "", api_key_id: "", environment: "test", scopes: [], status: 403,
             error: "This key's creator cannot be signed in (suspended or no email); create a new key." }
  }
  return {
    valid: true,
    tenant_id: data.tenant_id,
    api_key_id: data.api_key_id,
    environment: data.environment,
    scopes,
    created_by: data.created_by,
    db,
  }
}

/**
 * Check if a scope is allowed for the API key
 */
export function hasScope(auth: ApiAuthResult, scope: string): boolean {
  return auth.scopes.includes(scope) || auth.scopes.includes("*")
}
