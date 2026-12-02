import type { SupabaseClient } from "@supabase/supabase-js"

/*
  Spend metering — RALPH_BLUEPRINT §5.4.

  Every turn's token usage is stored in guide_messages.grounding.usage (see
  transcript.ts). This sums the current calendar month for the caller and
  compares it with the cap. Phase 1-2 cap: $50/month, the blueprint's figure.

  Prices are configuration, not constants in code: a price written here from
  memory would be a guess presented as a fact. Set
    RALPH_PRICE_INPUT_USD_PER_MTOK and RALPH_PRICE_OUTPUT_USD_PER_MTOK
  to the model's published per-million-token prices. Until both are set,
  tokens are still metered and reported, but cost is unknown and the cap is
  not enforced — and the response says so (level "unpriced").
*/

export type BudgetLevel = "ok" | "50" | "80" | "100" | "unpriced"

export type Budget = {
  month: string
  capUsd: number
  spentUsd: number | null
  inputTokens: number
  outputTokens: number
  level: BudgetLevel
}

function prices(): { input: number; output: number } | null {
  const input = Number(process.env.RALPH_PRICE_INPUT_USD_PER_MTOK)
  const output = Number(process.env.RALPH_PRICE_OUTPUT_USD_PER_MTOK)
  if (!Number.isFinite(input) || !Number.isFinite(output) || input <= 0 || output <= 0) return null
  return { input, output }
}

export function costOf(inputTokens: number, outputTokens: number): number | null {
  const p = prices()
  if (!p) return null
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000
}

export function capUsd(): number {
  const cap = Number(process.env.RALPH_MONTHLY_BUDGET_USD)
  return Number.isFinite(cap) && cap > 0 ? cap : 50
}

export function levelFor(spent: number | null, cap: number): BudgetLevel {
  if (spent === null) return "unpriced"
  const ratio = spent / cap
  if (ratio >= 1) return "100"
  if (ratio >= 0.8) return "80"
  if (ratio >= 0.5) return "50"
  return "ok"
}

/** This month's usage for the caller, from their own transcript (RLS: own rows). */
export async function monthToDate(db: SupabaseClient): Promise<Budget> {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const month = start.toISOString().slice(0, 7)
  const cap = capUsd()

  const { data } = await db
    .from("guide_messages")
    .select("grounding")
    .eq("sender", "assistant")
    .gte("created_at", start.toISOString())
    .limit(5000)

  let inputTokens = 0
  let outputTokens = 0
  for (const row of data ?? []) {
    const u = (row as { grounding?: { usage?: { input_tokens?: number; output_tokens?: number } } }).grounding?.usage
    inputTokens += Number(u?.input_tokens) || 0
    outputTokens += Number(u?.output_tokens) || 0
  }
  // Priced from tokens at today's configured prices, so one price change
  // re-prices the month consistently instead of mixing old and new.
  const spentUsd = costOf(inputTokens, outputTokens)
  return { month, capUsd: cap, spentUsd, inputTokens, outputTokens, level: levelFor(spentUsd, cap) }
}
