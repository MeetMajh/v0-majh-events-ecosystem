import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"

/*
  The switchboard (SUB-002; majh-foundry D-031, D-025, D-026; carbar-closeout migrations 130-131).

  Every feature ships complete. Whether the platform RUNS it right now is one database answer,
  public.feature_running(feature, tenant, context), which combines:
    - the platform switch (free_idle / metered / fixed_idle / gated),
    - the metered provider's monthly spend cap ($50 each for LiveKit, LiveKit egress and Mux),
    - gated approvals (bounties, music Tier 2; music Tier 3 needs each event's licence),
    - a business turning a feature off for itself or one event,
    - entitlement: public.has_feature, unchanged.

  Use featureRunning() before starting anything that costs money or needs a document. A feature
  that is off shows its reason; it is never a missing route or a hardcoded flag.
*/

export type SwitchClass = "free_idle" | "metered" | "fixed_idle" | "gated"

export type NotRunningReason =
  | "unknown_feature"
  | "switched_off"
  | "cap_reached"
  | "needs_event_document"
  | "off_here"
  | "not_in_plan"

export type FeatureRunning =
  | { running: true; class: SwitchClass }
  | { running: false; reason: NotRunningReason; class?: SwitchClass; note?: string; provider?: string; document?: string }

export type SwitchRow = {
  feature_key: string
  name: string
  category: string
  class: SwitchClass
  provider: string | null
  gate_scope: "platform" | "event" | null
  event_document_kind: "licence" | "permit" | null
  state: "on" | "off"
  reason: string
  changed_at: string
  running: boolean
  approvals: { id: string; context_id: string | null; document_kind: string; document_ref: string; approved_by: string; created_at: string }[]
}

export type ProviderRow = {
  provider: string
  label: string
  cap_minor: number
  currency: string
  month_spend_minor: number
  tripped: boolean
}

export type Switchboard = { month: string; home_tenant: string; switches: SwitchRow[]; providers: ProviderRow[] }

/** Plain-language reason a feature is not running, for the screen that would have used it. */
export function notRunningMessage(r: FeatureRunning): string | null {
  if (r.running) return null
  switch (r.reason) {
    case "switched_off":
      return "This feature is switched off on the platform right now."
    case "cap_reached":
      return "This month's budget for this feature has been used. It comes back next month, or sooner if the cap is raised."
    case "needs_event_document":
      return `This event needs its ${r.document ?? "document"} on file before this feature can run here.`
    case "off_here":
      return "This business has turned this feature off here."
    case "not_in_plan":
      return "This feature is not in this business's plan."
    default:
      return "This feature is not available."
  }
}

/**
 * Is the platform running this feature for this business (and event)?
 * Fails closed: any error reads as not running.
 */
export async function featureRunning(
  feature: string,
  opts: { tenantId?: string | null; contextId?: string | null; db?: SupabaseClient } = {},
): Promise<FeatureRunning> {
  const db = opts.db ?? (await createClient())
  const { data, error } = await db.rpc("feature_running", {
    p_feature: feature,
    p_tenant: opts.tenantId ?? null,
    p_context: opts.contextId ?? null,
  })
  if (error || !data) {
    console.error("[switches] feature_running", feature, error)
    return { running: false, reason: "switched_off", note: "could not be checked" }
  }
  return data as FeatureRunning
}

/** Everything the admin switchboard shows; null for anyone who is not a platform admin. */
export async function getSwitchboard(db?: SupabaseClient): Promise<Switchboard | null> {
  const client = db ?? (await createClient())
  const { data, error } = await client.rpc("switchboard")
  if (error) {
    console.error("[switches] switchboard", error)
    return null
  }
  return (data ?? null) as Switchboard | null
}
