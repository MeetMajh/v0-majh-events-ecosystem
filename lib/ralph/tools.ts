import { createHash } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { IntentError, intentCatalogue, proposeIntent, type Intent } from "@/lib/reflexive/intents"

/*
  Ralph's callable tools.

  RALPH_SOUL §5.4: "Ralph's lane exists in the database role, the tool
  registry, and the approval queue. The prompt is the fourth layer, not the
  first." These tools are written to that rule:

    - Every call runs with the CALLER'S session. Ralph can see and propose
      only what the signed-in person could; RLS and core.has_cap decide.
    - propose_intent always proposes as an AGENT. The intent kernel (084)
      will not let an agent proposal commit without a recorded human
      decision — a trigger enforces it, so nothing in this file can get it
      wrong in the dangerous direction.
    - There is deliberately no decide/approve tool. Approving is a person's
      act in the product (POST /api/intents/:id, cookie session only).

  The names here must match lib/grounding/manifest.ts, which generates the
  prompt from what is mounted. A tool defined here but not specified there
  fails the route's boot audit rather than being described to the model.
*/

export const RALPH_TOOL_NAMES = ["read_intent_catalogue", "propose_intent"] as const
export type RalphToolName = (typeof RALPH_TOOL_NAMES)[number]

/** Anthropic Messages API tool definitions. */
export const RALPH_TOOL_DEFINITIONS = [
  {
    name: "read_intent_catalogue",
    description:
      "Read the intent catalogue and the caller's tenants. Returns every intent type you can propose " +
      "(key, risk, required capability, and its closed payload contract: required and optional fields " +
      "with their types) and each tenant the signed-in person belongs to, with their role and " +
      "capabilities there. Call this before propose_intent to get the exact field names and the tenant_id.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "propose_intent",
    description:
      "Propose a business change as an intent, for a person to approve. You never commit anything: " +
      "the proposal is validated against the type's contract and domain rules and then waits in the " +
      "approval queue. Use only intent types and fields from read_intent_catalogue, and only a tenant_id " +
      "where the person holds the required capability. Report the returned status exactly: 'proposed' " +
      "means waiting for approval; 'rejected' means validation refused it, and the problems say why.",
    input_schema: {
      type: "object",
      properties: {
        tenant_id: { type: "string", description: "A tenant_id from read_intent_catalogue." },
        type: { type: "string", description: "An intent type key, e.g. booking.open." },
        payload: {
          type: "object",
          description: "Fields from the type's payload contract only. Unknown fields are refused.",
        },
        rationale: {
          type: "string",
          description: "One or two sentences: why you are proposing this, citing what the person asked.",
        },
      },
      required: ["tenant_id", "type", "payload", "rationale"],
      additionalProperties: false,
    },
  },
] as const

export type ToolOutcome = {
  ok: boolean
  /** JSON text returned to the model as the tool_result. */
  content: string
  /** Set when propose_intent produced an intent, so the route can surface it to the UI. */
  intent?: Intent
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Stable JSON, so the same proposal hashes the same however its keys were ordered. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  }
  return JSON.stringify(value)
}

/**
 * One proposal per (person, conversation, tenant, type, payload). If Ralph
 * proposes the same thing twice in a conversation — a retried turn, a model
 * that repeats itself — the kernel returns the first intent instead of
 * queuing a duplicate.
 */
export function proposalKey(
  userId: string,
  conversationKey: string,
  tenantId: string,
  type: string,
  payload: unknown,
): string {
  const digest = createHash("sha256")
    .update([userId, conversationKey, tenantId, type, canonical(payload)].join("\u0000"))
    .digest("hex")
  return `ralph:${digest.slice(0, 48)}`
}

export async function runRalphTool(
  name: string,
  input: unknown,
  ctx: { db: SupabaseClient; userId: string; conversationKey: string },
): Promise<ToolOutcome> {
  try {
    if (name === "read_intent_catalogue") {
      const [catalogue, tenants] = await Promise.all([
        intentCatalogue(ctx.db),
        ctx.db.rpc("my_tenants"),
      ])
      if (tenants.error) throw new IntentError(tenants.error.message, "unknown", tenants.error.code)
      return {
        ok: true,
        content: JSON.stringify({ intent_types: catalogue, your_tenants: tenants.data ?? [] }),
      }
    }

    if (name === "propose_intent") {
      const args = (input ?? {}) as Record<string, unknown>
      const tenantId = args.tenant_id
      const type = args.type
      const payload = args.payload
      const rationale = typeof args.rationale === "string" ? args.rationale.trim() : ""

      if (typeof tenantId !== "string" || !UUID_RE.test(tenantId)) {
        return { ok: false, content: JSON.stringify({ error: "tenant_id must be a uuid from read_intent_catalogue" }) }
      }
      if (typeof type !== "string" || !type) {
        return { ok: false, content: JSON.stringify({ error: "type is required" }) }
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return { ok: false, content: JSON.stringify({ error: "payload must be an object" }) }
      }
      if (!rationale) {
        return { ok: false, content: JSON.stringify({ error: "rationale is required for an agent proposal" }) }
      }

      const intent = await proposeIntent(ctx.db, {
        tenantId,
        type,
        payload: payload as Record<string, unknown>,
        idempotencyKey: proposalKey(ctx.userId, ctx.conversationKey, tenantId, type, payload),
        channel: "ralph",
        agent: { name: "ralph", rationale },
      })

      return {
        // A rejected proposal is a successful call that returned a refusal:
        // the model needs the problems to say so honestly.
        ok: true,
        intent,
        content: JSON.stringify({
          intent_id: intent.id,
          status: intent.status,
          intent_type: intent.intent_type,
          tenant_id: intent.tenant_id,
          validation: intent.validation,
          note:
            intent.status === "proposed"
              ? "Waiting in the approval queue. Nothing has changed yet."
              : intent.status === "rejected"
                ? "Refused by validation. Nothing has changed."
                : `Status ${intent.status}.`,
        }),
      }
    }

    return { ok: false, content: JSON.stringify({ error: `unknown tool ${name}` }) }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const kind = err instanceof IntentError ? err.kind : "unknown"
    return { ok: false, content: JSON.stringify({ error: message, kind }) }
  }
}
