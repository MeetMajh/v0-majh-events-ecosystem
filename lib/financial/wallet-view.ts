import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * A person's wallet as the financial pages show it, read from the tables money actually
 * moves through: `wallets` (balance) and `financial_transactions` (history). The older
 * ledger_balances / ledger_accounts tables these pages used do not exist, so they always
 * showed $0.00.
 *
 * Rows are shaped like the ledger-entry view the components expect: one entry on the
 * person's wallet, credit for money in and debit for money out.
 */
export interface WalletLedgerEntry {
  id: string
  account_id: string
  direction: "debit" | "credit"
  amount_cents: number
  created_at: string
  ledger_accounts: { id: string; account_type: string; name: string; reference_id: string | null } | null
}
export interface WalletTransaction {
  id: string
  transaction_type: string
  description: string | null
  status: string
  created_at: string
  posted_at: string | null
  reference_id: string | null
  reference_type: string | null
  idempotency_key: string | null
  ledger_entries: WalletLedgerEntry[]
}

export async function walletView(supabase: SupabaseClient, userId: string, limit = 50) {
  const [{ data: wallet }, { data: rows }, { data: escrow }] = await Promise.all([
    supabase.from("wallets").select("balance_cents, is_frozen").eq("user_id", userId).maybeSingle(),
    supabase
      .from("financial_transactions")
      .select("id, type, description, status, created_at, amount_cents, reference_id, reference_type, stripe_session_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase.from("escrow_accounts").select("funded_amount_cents, released_amount_cents, status").eq("funded_by", userId).eq("status", "funded"),
  ])
  const transactions: WalletTransaction[] = (rows ?? []).map((t: any) => ({
    id: t.id,
    transaction_type: t.type,
    description: t.description,
    status: t.status,
    created_at: t.created_at,
    posted_at: t.status === "completed" ? t.created_at : null,
    reference_id: t.reference_id,
    reference_type: t.reference_type,
    idempotency_key: t.stripe_session_id,
    ledger_entries: [
      {
        id: `${t.id}-wallet`,
        account_id: "wallet",
        direction: Number(t.amount_cents) >= 0 ? "credit" : "debit",
        amount_cents: Math.abs(Number(t.amount_cents)),
        created_at: t.created_at,
        ledger_accounts: { id: "wallet", account_type: "user_wallet", name: "Wallet", reference_id: userId },
      },
    ],
  }))
  const pendingCents = (rows ?? [])
    .filter((t: any) => t.type === "withdrawal" && t.status === "pending")
    .reduce((s: number, t: any) => s + Math.abs(Number(t.amount_cents)), 0)
  const escrowCents = (escrow ?? []).reduce(
    (s: number, e: any) => s + Number(e.funded_amount_cents ?? 0) - Number(e.released_amount_cents ?? 0), 0)
  return {
    balanceCents: Number(wallet?.balance_cents ?? 0),
    frozen: !!wallet?.is_frozen,
    pendingCents,
    escrowCents,
    transactions,
  }
}
