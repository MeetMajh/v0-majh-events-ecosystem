import "server-only"
import { cookies } from "next/headers"
import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Which business is the signed-in person acting for?
 *
 * Membership is answered by `public.my_businesses()` (migration 109), which reads
 * core.memberships — the same table every permission check uses. Never read
 * `tenant_memberships` / `organization_members` with `.single()`: a person in two
 * businesses made that query fail, and a person in none was sent to a page that
 * does not exist.
 *
 * The choice between several businesses is, in order: an explicit `?business=` slug
 * or id, the `active_business` cookie, then the first business the person belongs to
 * (owner first). Nothing here grants anything; it only picks among what the
 * database already says the person may act for.
 */
export interface Business {
  /** core.tenants id — what permissions, rewards and Close-out use. */
  tenantId: string
  /** public.tenants id — what the older commercial tables (ledger, tickets, team) use. */
  platformTenantId: string | null
  name: string
  slug: string
  /** core role (owner, admin, manager, staff, viewer) or "platform" for platform staff. */
  role: string
  rank: number
}

export const ACTIVE_BUSINESS_COOKIE = "active_business"

export async function myBusinesses(supabase: SupabaseClient): Promise<Business[]> {
  const { data, error } = await supabase.rpc("my_businesses")
  if (!error && Array.isArray(data)) {
    return (data as any[]).map((b) => ({
      tenantId: b.tenant_id,
      platformTenantId: b.platform_tenant_id ?? null,
      name: b.name,
      slug: b.slug,
      role: b.role,
      rank: Number(b.rank ?? 9),
    }))
  }
  // Before migration 109 is applied: the legacy table, without .single().
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return []
  const { data: legacy } = await supabase
    .from("tenant_memberships")
    .select("tenant_id, role, tenants(name, slug)")
    .eq("user_id", auth.user.id)
  return (legacy ?? []).map((m: any) => {
    const t = Array.isArray(m.tenants) ? m.tenants[0] : m.tenants
    return {
      tenantId: m.tenant_id,
      platformTenantId: m.tenant_id,
      name: t?.name ?? "Business",
      slug: t?.slug ?? "",
      role: m.role,
      rank: m.role === "owner" ? 0 : m.role === "admin" ? 1 : 3,
    }
  })
}

/** The business to act for, or null when the person belongs to none. */
export async function activeBusiness(
  supabase: SupabaseClient,
  requested?: string | null,
): Promise<Business | null> {
  const list = await myBusinesses(supabase)
  if (list.length === 0) return null
  const pick = (key?: string | null) =>
    key ? list.find((b) => b.slug === key || b.tenantId === key || b.platformTenantId === key) : undefined
  let fromCookie: string | undefined
  try {
    fromCookie = (await cookies()).get(ACTIVE_BUSINESS_COOKIE)?.value
  } catch {
    fromCookie = undefined
  }
  // Default: the site's home business (NEXT_PUBLIC_HOME_BUSINESS_SLUG, per deployment), else the
  // first business the person belongs to.
  const home = process.env.NEXT_PUBLIC_HOME_BUSINESS_SLUG ?? "majh-events"
  return pick(requested) ?? pick(fromCookie) ?? pick(home) ?? list.find((b) => b.role !== "platform") ?? list[0]
}

/**
 * The business this deployment of the site belongs to (majhevents.com → MAJH Events), for
 * pages and webhooks with no signed-in business context: the public shop, the player rewards
 * page, Stripe events. Set NEXT_PUBLIC_HOME_BUSINESS_SLUG per deployment; looked up by slug,
 * never a hardcoded id, so another tenant's deployment points at its own business.
 */
let homeCache: { slug: string; id: string } | null = null
export async function homeBusinessTenantId(): Promise<string> {
  const slug = process.env.NEXT_PUBLIC_HOME_BUSINESS_SLUG ?? "majh-events"
  if (homeCache?.slug === slug) return homeCache.id
  const { createAdminClient } = await import("@/lib/supabase/server")
  const { data } = await createAdminClient().schema("core").from("tenants").select("id").eq("slug", slug).maybeSingle()
  if (!data?.id) throw new Error(`Home business "${slug}" is not a tenant (NEXT_PUBLIC_HOME_BUSINESS_SLUG)`)
  homeCache = { slug, id: data.id as string }
  return homeCache.id
}
