import "server-only"

/**
 * Stripe Global Payouts (T-207, migration 129): cash withdrawals for players outside the US.
 *
 * Stripe will not open Connect accounts for this platform outside the US, so a non-US player is a
 * Global Payouts *recipient*: a Stripe v2 Account that the player completes on a Stripe-hosted form
 * (bank account, Pix, or card, depending on country). MAJH pays them with a PayoutIntent from its
 * Global Payouts balance (a Stripe FinancialAccount, funded separately from the payments balance).
 *
 * These are Stripe API v2 endpoints. The installed stripe-node predates them, so this module calls
 * them over HTTPS. In live mode Stripe requires a *restricted* key for Global Payouts:
 *   STRIPE_GLOBAL_PAYOUTS_KEY  - rk_live_... with Recipient Configuration (write), Money Management
 *                                Financial Accounts (read), Payout Methods (write), Outbound
 *                                Payments (write), Payout Intents (write)
 *   STRIPE_GLOBAL_PAYOUTS_FINANCIAL_ACCOUNT - optional; the first USD financial account otherwise
 *   STRIPE_GLOBAL_PAYOUTS_WEBHOOK_SECRET    - the signing secret of the v2 (thin) event destination
 * Without the key, non-US withdrawals keep going to finance.
 */

const API = "https://api.stripe.com"
const VERSION = "2026-10-28.endive"

/**
 * What each country's recipients are asked to set up, for a US sender paying individuals.
 * From Stripe's Global Payouts recipient requirements (checked 2026-12-09); Argentina and Colombia
 * were added by Stripe on 2026-03-25. A country missing here goes to finance. If Stripe refuses a
 * capability for a country, the withdrawal also goes to finance; nothing is lost.
 */
const CAPABILITIES: Record<string, string[][]> = {
  TT: [["bank_accounts", "local"]],
  JM: [["bank_accounts", "local"]],
  GY: [["bank_accounts", "swift"]],
  LC: [["bank_accounts", "swift"]],
  BR: [["pix"], ["bank_accounts", "local"]],
  PE: [["bank_accounts", "local"]],
  EC: [["bank_accounts", "swift"]],
  AR: [["bank_accounts", "local"]],
  CO: [["bank_accounts", "local"]],
}

export class GlobalPayoutsError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message)
  }
}

export function globalPayoutsEnabled(): boolean {
  return !!process.env.STRIPE_GLOBAL_PAYOUTS_KEY
}

export function globalPayoutsCountry(country: string | null | undefined): boolean {
  return !!country && country.toUpperCase() in CAPABILITIES
}

async function gp<T = any>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; context?: string; idempotencyKey?: string } = {},
): Promise<T> {
  const key = process.env.STRIPE_GLOBAL_PAYOUTS_KEY
  if (!key) throw new GlobalPayoutsError("Global Payouts is not configured")
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Stripe-Version": VERSION,
  }
  if (init.body !== undefined) headers["Content-Type"] = "application/json"
  if (init.context) headers["Stripe-Context"] = init.context
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : {}
  if (!res.ok) {
    const err = json?.error ?? {}
    throw new GlobalPayoutsError(err.message || `Stripe ${res.status}`, res.status, err.code || err.type)
  }
  return json as T
}

/** Create the player's recipient Account (once). */
export async function createRecipient(opts: {
  userId: string
  email: string
  name: string
  country: string
}): Promise<string> {
  const country = opts.country.toUpperCase()
  const caps: Record<string, any> = {}
  for (const path of CAPABILITIES[country] ?? []) {
    if (path.length === 1) caps[path[0]] = { requested: true }
    else caps[path[0]] = { ...(caps[path[0]] ?? {}), [path[1]]: { requested: true } }
  }
  const account = await gp<{ id: string }>("/v2/core/accounts", {
    body: {
      contact_email: opts.email,
      display_name: opts.name.slice(0, 100) || opts.email,
      identity: { country: country.toLowerCase(), entity_type: "individual" },
      configuration: { recipient: { capabilities: caps } },
      metadata: { user_id: opts.userId, platform: "majh-events" },
      include: ["identity", "configuration.recipient", "requirements"],
    },
    idempotencyKey: `gp-recipient-${opts.userId}`,
  })
  return account.id
}

/** A single-use, 5-minute link to the Stripe-hosted form. Redirect the signed-in player to it. */
export async function recipientFormUrl(accountId: string, origin: string, update = false): Promise<string> {
  const type = update ? "account_update" : "account_onboarding"
  const link = await gp<{ url: string }>("/v2/core/account_links", {
    body: {
      account: accountId,
      use_case: {
        type,
        [type]: {
          return_url: `${origin}/dashboard/financials/withdraw?payout_setup=done`,
          refresh_url: `${origin}/api/wallet/global-payouts/onboard`,
        },
      },
    },
  })
  return link.url
}

/** Ready when a requested capability is active and a payout method is attached. */
export async function recipientStatus(accountId: string): Promise<"ready" | "onboarding" | "restricted"> {
  const account = await gp<any>(
    `/v2/core/accounts/${encodeURIComponent(accountId)}?include[0]=configuration.recipient&include[1]=requirements`,
  )
  const caps = account?.configuration?.recipient?.capabilities ?? {}
  const statuses: string[] = []
  const walk = (o: any) => {
    if (!o || typeof o !== "object") return
    if (typeof o.status === "string") statuses.push(o.status)
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v)
  }
  walk(caps)
  if (!statuses.includes("active")) {
    return statuses.some((s) => s === "restricted" || s === "unsupported") && !statuses.includes("pending")
      ? "restricted"
      : "onboarding"
  }
  const methods = await gp<{ data: unknown[] }>("/v2/money_management/payout_methods", { context: accountId })
  return methods?.data?.length ? "ready" : "onboarding"
}

let cachedFinancialAccount: string | null = null
async function financialAccountId(): Promise<string> {
  if (process.env.STRIPE_GLOBAL_PAYOUTS_FINANCIAL_ACCOUNT) return process.env.STRIPE_GLOBAL_PAYOUTS_FINANCIAL_ACCOUNT
  if (cachedFinancialAccount) return cachedFinancialAccount
  const list = await gp<{ data: Array<{ id: string; status?: string; balance?: any; storage?: any }> }>(
    "/v2/money_management/financial_accounts",
  )
  const open = (list.data ?? []).filter((f) => !f.status || f.status === "open")
  const usd = open.find((f) => JSON.stringify(f).toLowerCase().includes('"usd"')) ?? open[0]
  if (!usd) throw new GlobalPayoutsError("No Global Payouts balance (financial account) found")
  cachedFinancialAccount = usd.id
  return usd.id
}

/**
 * Send a withdrawal: USD from MAJH's Global Payouts balance to the player's default payout method
 * (Stripe converts to local currency where the method needs it). Idempotent per withdrawal.
 */
export async function sendGlobalPayout(opts: {
  withdrawalId: string
  recipientAccountId: string
  amountCents: number
}): Promise<{ id: string; status: string }> {
  const fa = await financialAccountId()
  return gp<{ id: string; status: string }>("/v2/money_management/payout_intents", {
    body: {
      from: { financial_account: fa, currency: "usd" },
      to: { recipient: opts.recipientAccountId },
      amount: { value: opts.amountCents, currency: "usd" },
      description: "MAJH wallet withdrawal",
      statement_descriptor: "MAJH EVENTS",
      metadata: { withdrawal_request_id: opts.withdrawalId, type: "wallet_withdrawal" },
    },
    idempotencyKey: `wallet-withdrawal-${opts.withdrawalId}`,
  })
}

export async function getPayoutIntent(id: string): Promise<any> {
  return gp(`/v2/money_management/payout_intents/${encodeURIComponent(id)}`)
}

export async function cancelPayoutIntent(id: string): Promise<void> {
  await gp(`/v2/money_management/payout_intents/${encodeURIComponent(id)}/cancel`, { body: {} })
}

/** Fetch the object a thin v2 event points at (`related_object.url`). */
export async function fetchRelated(url: string): Promise<any> {
  if (!url.startsWith("/v2/")) throw new GlobalPayoutsError("unexpected related object url")
  return gp(url)
}
