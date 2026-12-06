import { createHash } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { CONTEXT_SCOPES, getPlatformContext, type ContextScope } from "@/lib/ai/context"
import { IntentError, intentCatalogue, proposeIntent, type Intent } from "@/lib/reflexive/intents"

/*
  Ralph's tool registry — the single source of truth for what Ralph can call.

  One array holds each tool's definition AND its executor. The route sends
  the definitions to the model and runs the executors; the manifest
  (lib/grounding/manifest.ts) is narrowed to exactly these names, and the
  system prompt is generated from the manifest. A tool cannot be described
  to the model without being runnable here, and cannot run here without
  being specified there (the route's boot audit fails if the two disagree).

  RALPH_SOUL §5.4: "Ralph's lane exists in the database role, the tool
  registry, and the approval queue. The prompt is the fourth layer."

    - Every executor runs with the CALLER'S session (ctx.db). Ralph can read
      and propose only what the signed-in person could; RLS and
      core.has_cap decide. No executor is handed a service-role client.
    - propose_intent always proposes as the AGENT 'ralph'. The intent
      kernel (084) refuses to commit an agent proposal without a person's
      recorded decision — a trigger enforces it, so this file cannot get it
      wrong in the dangerous direction. (Proposing as 'human' would let an
      auto-risk type like booking.open commit on the spot.)
    - There is deliberately no decide/approve tool. Approving is a person's
      act in the product: /dashboard/admin/inbox, or POST /api/intents/:id
      with a cookie session.
*/

export type ToolContext = { db: SupabaseClient; userId: string; conversationKey: string }

export type ToolOutcome = {
  ok: boolean
  /** JSON text returned to the model as the tool_result. */
  content: string
  /** Set when propose_intent produced an intent, so the route can surface it to the UI. */
  intent?: Intent
}

type RalphTool = {
  name: string
  description: string
  input_schema: Record<string, unknown>
  execute: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TABLE_RE = /^[a-z_][a-z0-9_]{0,62}$/
const MAX_TABLES = 25

const json = (v: unknown) => JSON.stringify(v)
const fail = (error: string, extra: Record<string, unknown> = {}): ToolOutcome => ({
  ok: false,
  content: json({ error, ...extra }),
})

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
 * proposes the same thing twice — a retried turn, a model that repeats
 * itself — the kernel returns the first intent instead of queuing a duplicate.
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

const errorOf = (err: unknown) => ({
  message: err instanceof Error ? err.message : String(err),
  kind: err instanceof IntentError ? err.kind : "unknown",
})

export const RALPH_TOOLS: RalphTool[] = [
  {
    name: "get_platform_context",
    description:
      "Read the database's structure and, for named tables, how many rows the signed-in person can see. " +
      "Scopes: 'db.schema' (tables and columns), 'rls' (policies), 'rls_status' (RLS on/off per table), " +
      "'counts' (row counts). Pass `tables` (up to 25 names) to get columns, policies and counts for those " +
      "tables; without `tables`, schema returns table names only and counts are refused. Counts are what " +
      "RLS lets this person see, not the whole database. A table that cannot be counted is reported in " +
      "countErrors: say it could not be counted, never guess a number.",
    input_schema: {
      type: "object",
      properties: {
        scope: { type: "array", items: { type: "string", enum: CONTEXT_SCOPES }, minItems: 1 },
        tables: { type: "array", items: { type: "string" }, maxItems: MAX_TABLES },
      },
      required: ["scope"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const scope = (Array.isArray(input.scope) ? input.scope : []).filter((s): s is ContextScope =>
        CONTEXT_SCOPES.includes(s as ContextScope),
      )
      if (!scope.length) return fail(`scope must include one of ${CONTEXT_SCOPES.join(", ")}`)
      const tables = (Array.isArray(input.tables) ? input.tables : [])
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.replace(/^public\./, ""))
      if (tables.length > MAX_TABLES) return fail(`at most ${MAX_TABLES} tables per call`)
      const bad = tables.filter((t) => !TABLE_RE.test(t))
      if (bad.length) return fail(`not table names: ${bad.join(", ")}`)
      if (scope.includes("counts") && !tables.length) {
        return fail("counts need `tables`: name up to 25 tables to count")
      }

      const ctxOut = await getPlatformContext(scope, {
        rowsClient: ctx.db,
        countsVisibleTo: "caller",
        tables: tables.length ? tables : undefined,
      })

      // Keep the tool result small enough to reason over.
      const want = new Set(tables)
      const result: Record<string, unknown> = {}
      if (ctxOut.schema) {
        result.schema = tables.length
          ? ctxOut.schema.filter((t) => want.has(t.table_name))
          : ctxOut.schema.map((t) => t.table_name)
      }
      if (ctxOut.rls) {
        result.rls = tables.length
          ? ctxOut.rls.filter((p) => want.has(p.table))
          : Object.entries(
              ctxOut.rls.reduce<Record<string, number>>((acc, p) => ((acc[p.table] = (acc[p.table] ?? 0) + 1), acc), {}),
            ).map(([table, policies]) => ({ table, policies }))
      }
      if (ctxOut.rls_status !== undefined) {
        const rows = Array.isArray(ctxOut.rls_status) ? ctxOut.rls_status : []
        result.rls_status = tables.length
          ? rows.filter((r: any) => want.has(r?.table ?? r?.tablename ?? r?.table_name))
          : rows
      }
      if (ctxOut.counts) {
        result.counts = ctxOut.counts
        result.counts_visible_to = "the signed-in person (RLS applied)"
      }
      if (ctxOut.countErrors) result.countErrors = ctxOut.countErrors
      if (ctxOut.errors) result.errors = ctxOut.errors

      const anyData = ["schema", "rls", "rls_status", "counts"].some((k) => k in result)
      return { ok: anyData, content: json(result) }
    },
  },

  {
    name: "read_intent_catalogue",
    description:
      "Read the intent catalogue and the signed-in person's tenants. Returns every intent type you can " +
      "propose (key, risk, required capability, and its closed payload contract: required and optional " +
      "fields with their types) and each tenant the person belongs to, with role and capabilities. Call " +
      "this before propose_intent to get the exact field names and the tenant_id.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    async execute(_input, ctx) {
      try {
        const [catalogue, tenants] = await Promise.all([intentCatalogue(ctx.db), ctx.db.rpc("my_tenants")])
        if (tenants.error) return fail(tenants.error.message)
        return { ok: true, content: json({ intent_types: catalogue, your_tenants: tenants.data ?? [] }) }
      } catch (err) {
        const e = errorOf(err)
        return fail(e.message, { kind: e.kind })
      }
    },
  },

  {
    name: "propose_intent",
    description:
      "Propose a business change as an intent, for a person to approve. You never commit anything: the " +
      "proposal is validated against the type's contract and domain rules and then waits in the approval " +
      "queue. Use only intent types and fields from read_intent_catalogue, and only a tenant_id where the " +
      "person holds the required capability. Report the returned status exactly: 'proposed' means waiting " +
      "for approval and nothing has changed; 'rejected' means validation refused it, and the problems say why.",
    input_schema: {
      type: "object",
      properties: {
        tenant_id: { type: "string", description: "A tenant_id from read_intent_catalogue." },
        type: { type: "string", description: "An intent type key, e.g. booking.open." },
        payload: { type: "object", description: "Fields from the type's payload contract only." },
        rationale: {
          type: "string",
          description: "One or two sentences: why you are proposing this, citing what the person asked.",
        },
      },
      required: ["tenant_id", "type", "payload", "rationale"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const { tenant_id: tenantId, type, payload } = input
      const rationale = typeof input.rationale === "string" ? input.rationale.trim() : ""
      if (typeof tenantId !== "string" || !UUID_RE.test(tenantId)) {
        return fail("tenant_id must be a uuid from read_intent_catalogue")
      }
      if (typeof type !== "string" || !type) return fail("type is required")
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fail("payload must be an object")
      if (!rationale) return fail("rationale is required for an agent proposal")

      try {
        const intent = await proposeIntent(ctx.db, {
          tenantId,
          type,
          payload: payload as Record<string, unknown>,
          idempotencyKey: proposalKey(ctx.userId, ctx.conversationKey, tenantId, type, payload),
          channel: "ralph",
          agent: { name: "ralph", rationale },
        })
        // A rejected proposal is a successful call that returned a refusal:
        // the model needs the problems to say so honestly.
        return {
          ok: true,
          intent,
          content: json({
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
      } catch (err) {
        const e = errorOf(err)
        return fail(e.message, { kind: e.kind })
      }
    },
  },

  {
    name: "query_intents",
    description:
      "Read intents and what happened to them: proposed (waiting for approval), committed, rejected, " +
      "failed or cancelled, newest first, with who decided and any validation problems. Use this to answer " +
      "'did it go through?' — never answer that from memory. Filter by tenant_id and/or status; limit up to 50.",
    input_schema: {
      type: "object",
      properties: {
        tenant_id: { type: "string" },
        status: { type: "string", enum: ["proposed", "committed", "rejected", "failed", "cancelled"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const tenant = typeof input.tenant_id === "string" ? input.tenant_id : null
      if (tenant && !UUID_RE.test(tenant)) return fail("tenant_id must be a uuid")
      const { data, error } = await ctx.db.rpc("recent_intents", {
        p_tenant: tenant,
        p_status: typeof input.status === "string" ? input.status : null,
        p_limit: typeof input.limit === "number" ? input.limit : 20,
      })
      if (error) return fail(error.message)
      return { ok: true, content: json({ intents: data ?? [] }) }
    },
  },

  {
    name: "find_player",
    description:
      "Look up players by username or display name to get their user_id (needed for loyalty.earn). " +
      "Returns up to 10 matches with id, username, display name and career record. If several match, " +
      "ask which one; never pick for the person. Points balances are private and are not returned.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", minLength: 2, maxLength: 40 } },
      required: ["query"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const q = typeof input.query === "string" ? input.query.trim() : ""
      // Letters, digits, spaces, dot, dash and underscore only: the value is
      // placed inside a PostgREST or() filter, where commas and brackets
      // would change its meaning.
      if (!/^[\p{L}\p{N} ._-]{2,40}$/u.test(q)) {
        return fail("query must be 2-40 letters, digits, spaces, dots, dashes or underscores")
      }
      const pattern = `*${q.replace(/[_]/g, "\\_")}*`
      const { data, error } = await ctx.db
        .from("profiles")
        .select("id, username, display_name, first_name, last_name, career_wins, career_tournaments")
        .or(`username.ilike.${pattern},display_name.ilike.${pattern}`)
        .limit(10)
      if (error) return fail(error.message)
      const players = data ?? []
      return { ok: true, content: json({ count: players.length, players }) }
    },
  },

  {
    name: "read_enquiries",
    description:
      "Read contact-form enquiries, newest first. Default status 'new' = still waiting to be triaged. " +
      "Each has id, name, email, type (general, sponsor_inquiry, tournament_inquiry, partnership, recruitment, other), " +
      "subject and message. To route one, propose an enquiry.triage intent with submission_id = its id and " +
      "route crm (file the sender as a CRM client), spam, or dismiss. Only people who manage the tenant can see these; " +
      "an empty list for someone else is permissions, not an empty inbox — say so.",
    input_schema: {
      type: "object",
      properties: {
        tenant_id: { type: "string" },
        status: { type: "string", enum: ["new", "read", "responded", "triaged", "spam"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const tenant = typeof input.tenant_id === "string" ? input.tenant_id : null
      if (tenant && !UUID_RE.test(tenant)) return fail("tenant_id must be a uuid")
      const { data, error } = await ctx.db.rpc("recent_enquiries", {
        p_tenant: tenant,
        p_status: typeof input.status === "string" ? input.status : "new",
        p_limit: typeof input.limit === "number" ? input.limit : 20,
      })
      if (error) return fail(error.message)
      const enquiries = data ?? []
      return { ok: true, content: json({ count: enquiries.length, enquiries }) }
    },
  },
]

export const RALPH_TOOL_NAMES = RALPH_TOOLS.map((t) => t.name)

/** What the Messages API receives: definitions only, never the executors. */
export const RALPH_TOOL_DEFINITIONS = RALPH_TOOLS.map(({ name, description, input_schema }) => ({
  name,
  description,
  input_schema,
}))

export async function runRalphTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = RALPH_TOOLS.find((t) => t.name === name)
  if (!tool) return fail(`unknown tool ${name}`)
  const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  try {
    return await tool.execute(args, ctx)
  } catch (err) {
    // An executor that throws is reported, never swallowed into a fake result.
    return fail(err instanceof Error ? err.message : String(err))
  }
}
