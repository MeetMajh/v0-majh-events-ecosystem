/**
 * Which tenant a write belongs to, stated rather than defaulted.
 *
 * WHY THIS FILE EXISTS
 *
 * 34 inserts across this repository wrote rows into tenant-scoped tables
 * without ever mentioning `tenant_id`. The string "tenant_id" appeared zero
 * times in every file that writes them. The column was filled by a database
 * default:
 *
 *   tenant_id uuid NOT NULL DEFAULT core.default_tenant_for_insert('<uuid>')
 *
 * on 34 tables — the 22 `cb_*` tables defaulting to Car Bar, the other 12 to
 * MAJH Events. That function is not a constant. It reads:
 *
 *   auth.uid() is null            -> the hardcoded fallback  (service role)
 *   caller belongs to no tenant   -> the hardcoded fallback
 *   caller belongs to exactly one -> THAT CALLER'S TENANT
 *   caller belongs to two or more -> the hardcoded fallback
 *
 * The third branch is the defect, and it is reachable with the people who
 * actually hold accounts today: there is one user who belongs only to Car Bar
 * and one who belongs only to MAJH Events. Two of them filling in the same
 * form produce rows in two different tenants, and a MAJH-Events-only user
 * writing through the CarBarDMV dashboard files a Car Bar row under MAJH
 * Events. Nothing was mis-filed yet — all 184 existing rows sit in their
 * table's own brand — but that is luck about who has used which screen, not a
 * property of the code.
 *
 * So the brand is named at the call site. These tables are brand-partitioned
 * by construction: `cb_*` is the Car Bar estate, reached through
 * app/dashboard/carbardmv and components/carbardmv; the rest is the MAJH
 * Events estate — the shop, the esports surface, news, admin. Which tenant a
 * row belongs to is a property of the table and the surface, not of whoever
 * happened to be signed in.
 *
 * NOT A PERMISSION. Every one of these 34 tables is protected by policies on
 * `core.has_cap(tenant_id, …)` — 60 of them. Naming a tenant here that the
 * caller has no capability for gets the insert refused with 42501; it does
 * not grant anything. This file decides where a row is FILED, never who may
 * file it.
 *
 * ONE OPEN QUESTION, deliberately not decided here. See crm-actions.ts.
 */

/** Car Bar Hospitality Group — core.tenants slug `carbar`. The `cb_*` estate. */
export const CAR_BAR_TENANT_ID = "7ae8cf09-ac9e-4d27-a976-76448f362c75";

/** MAJH Events — core.tenants slug `majh-events`. Shop, esports, news, admin. */
export const MAJH_EVENTS_TENANT_ID = "7cd61ecc-3eaf-4c41-bdaf-88c96214f89c";

/**
 * Stamp a tenant onto a payload that is built elsewhere — a mapped array, or
 * an object assembled across several lines before it is inserted.
 *
 * The tenant is spread FIRST so that a payload which already carries its own
 * `tenant_id` wins. A caller that has done the thinking should not be
 * overridden by a default dressed up as a helper.
 */
export function withTenant<T>(payload: T, tenantId: string): T {
  if (Array.isArray(payload)) {
    return payload.map((row) => ({ tenant_id: tenantId, ...row })) as unknown as T;
  }
  return { tenant_id: tenantId, ...(payload as object) } as T;
}
