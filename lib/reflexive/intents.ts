import type { SupabaseClient } from "@supabase/supabase-js";

/*
  The intent kernel, from the application side.

  Every channel — the web app, the companion app, a Discord bot, a Twitch
  extension, a kiosk, Ralph — changes business state the same way: it
  PROPOSES an intent. The database validates it against the type's closed
  payload contract and its domain rules, commits it under the caller's own
  authority, and keeps the record. See migration 084 for the guarantees,
  and verify_intent_kernel.sql for the 24 probes that hold them.

  Nothing here is trusted for safety. This file is ergonomics; the guards
  are triggers and RLS, so a bug here can produce a refusal, never a breach.
*/

export type IntentStatus = "proposed" | "committed" | "rejected" | "failed" | "cancelled";
export type ActorKind = "human" | "agent";
export type Channel =
  | "web" | "companion" | "ralph" | "discord" | "twitch" | "api" | "webhook" | "kiosk";
export type Risk = "auto" | "approve" | "four_eyes";

export type Validation = {
  ok: boolean;
  problems: string[];
  stage: "contract" | "domain";
};

export type Intent = {
  id: string;
  tenant_id: string;
  intent_type: string;
  type_version: number;
  idempotency_key: string;
  payload: Record<string, unknown>;
  actor_id: string;
  actor_kind: ActorKind | "connector" | "system";
  agent_name: string | null;
  channel: Channel;
  rationale: string | null;
  status: IntentStatus;
  validation: Validation | null;
  result: Record<string, unknown> | null;
  subject_type: string | null;
  subject_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type IntentType = {
  key: string;
  version: number;
  title: string;
  description: string;
  required_cap: string;
  risk: Risk;
  payload_contract: {
    required?: Record<string, string>;
    optional?: Record<string, string>;
  };
};

export type ProposeInput = {
  tenantId: string;
  type: string;
  payload: Record<string, unknown>;
  /** Stable per logical request: a retry with the same key returns the same intent. */
  idempotencyKey: string;
  channel?: Channel;
  /** Set only when an agent is proposing. A rationale is then mandatory. */
  agent?: { name: string; rationale: string };
};

/** Errors the database raises on purpose, mapped to what a caller can do about them. */
export class IntentError extends Error {
  constructor(
    message: string,
    public readonly kind: "forbidden" | "conflict" | "invalid" | "unknown",
    public readonly code?: string,
  ) {
    super(message);
    this.name = "IntentError";
  }
}

function toIntentError(err: { message: string; code?: string }): IntentError {
  switch (err.code) {
    case "42501":
      return new IntentError(err.message, "forbidden", err.code);
    case "23505":
      return new IntentError(err.message, "conflict", err.code);
    case "23514":
    case "22P02":
      return new IntentError(err.message, "invalid", err.code);
    default:
      return new IntentError(err.message, "unknown", err.code);
  }
}

const KEY_RE = /^[A-Za-z0-9._:-]{8,200}$/;

export async function proposeIntent(db: SupabaseClient, input: ProposeInput): Promise<Intent> {
  if (!KEY_RE.test(input.idempotencyKey)) {
    throw new IntentError(
      "idempotencyKey must be 8-200 characters of letters, digits, . _ : -",
      "invalid",
    );
  }
  if (input.agent && !input.agent.rationale.trim()) {
    throw new IntentError("an agent proposal needs a rationale", "invalid");
  }
  const { data, error } = await db.rpc("propose_intent", {
    p_tenant: input.tenantId,
    p_type: input.type,
    p_payload: input.payload,
    p_idempotency_key: input.idempotencyKey,
    p_actor_kind: input.agent ? "agent" : "human",
    p_agent_name: input.agent?.name ?? null,
    p_channel: input.channel ?? (input.agent ? "ralph" : "web"),
    p_rationale: input.agent?.rationale ?? null,
  });
  if (error) throw toIntentError(error);
  return data as Intent;
}

export async function decideIntent(
  db: SupabaseClient,
  intentId: string,
  approve: boolean,
  note?: string,
): Promise<Intent> {
  const { data, error } = await db.rpc("decide_intent", {
    p_intent_id: intentId,
    p_approve: approve,
    p_note: note ?? null,
  });
  if (error) throw toIntentError(error);
  return data as Intent;
}

/** Withdraw your own proposal. Returns null if it was not yours or no longer proposed. */
export async function cancelIntent(db: SupabaseClient, intentId: string): Promise<Intent | null> {
  const { data, error } = await db.rpc("cancel_intent", { p_intent_id: intentId });
  if (error) throw toIntentError(error);
  return (data as Intent | null) ?? null;
}

/** Dry run: what would happen, with nothing written. */
export async function validateIntent(
  db: SupabaseClient,
  tenantId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<Validation & { authorized: boolean }> {
  const { data, error } = await db.rpc("intent_validate", {
    p_tenant: tenantId,
    p_type: type,
    p_payload: payload,
  });
  if (error) throw toIntentError(error);
  return data as Validation & { authorized: boolean };
}

/** The self-describing catalogue: every intent a caller can ask for, and its contract. */
export async function intentCatalogue(db: SupabaseClient): Promise<IntentType[]> {
  const { data, error } = await db.rpc("intent_catalogue");
  if (error) throw toIntentError(error);
  return (data ?? []) as IntentType[];
}

/** Proposals waiting for a human decision in a tenant, oldest first. */
export async function intentQueue(db: SupabaseClient, tenantId: string): Promise<Intent[]> {
  const { data, error } = await db.rpc("intent_queue", { p_tenant: tenantId });
  if (error) throw toIntentError(error);
  return (data ?? []) as Intent[];
}

/** What a caller should do next, read off the intent's own state. */
export function describeOutcome(intent: Intent): string {
  switch (intent.status) {
    case "committed":
      return intent.subject_type
        ? `done: ${intent.subject_type} ${intent.subject_id}`
        : "done";
    case "proposed":
      return "waiting for a decision from someone who holds the capability";
    case "rejected":
      return intent.validation && !intent.validation.ok
        ? `refused: ${intent.validation.problems.join("; ")}`
        : `rejected${intent.decision_note ? `: ${intent.decision_note}` : ""}`;
    case "failed":
      return `failed at commit: ${intent.error ?? "validation no longer held"}`;
    case "cancelled":
      return "withdrawn by the proposer";
  }
}
