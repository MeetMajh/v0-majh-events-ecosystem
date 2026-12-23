/*
  Tips (migration 211, founder decisions 2026-12-23): no MAJH fee at launch; by card the real card fee comes off and the
  viewer sees an estimate first; card tips are held for payout for a few days; recipients opt in and must be 18+.
*/

export type TipProfile = {
  user_id: string
  name: string | null
  avatar_url: string | null
  accepts: boolean
  reason: string | null
  thanks: string | null
  min_cents: number
  max_cents: number
  platform_fee_bps: number
  card_fee_bps: number
  card_fee_fixed_cents: number
  card_hold_days: number
  wallet_on?: boolean
  card_on?: boolean
}

export type TipQuote = {
  ok: boolean
  reason?: string
  amount_cents: number
  platform_fee_cents: number
  card_fee_cents: number
  card_fee_is_estimate: boolean
  recipient_gets_cents: number
  wallet_balance_cents: number | null
  held_days: number
  min?: number
  max?: number
  room?: number
}

export const usd = (cents: number | null | undefined) => `$${((cents ?? 0) / 100).toFixed(2)}`

const REASONS: Record<string, string> = {
  sign_in: "Sign in to tip.",
  cannot_tip_yourself: "You can't tip yourself.",
  no_such_person: "That person isn't on MAJH.",
  not_accepting_tips: "This person hasn't turned tips on.",
  recipient_not_eligible: "This person can't receive tips right now.",
  tipper_needs_birthday: "Add your birthday on your profile first: tipping is for adults (18+).",
  tipper_under_18: "Tipping is for adults (18+).",
  needs_birthday: "Add your birthday on your profile first: receiving tips is for adults (18+).",
  under_18: "Receiving tips is for adults (18+).",
  bad_amount: "Pick an amount between the minimum and the maximum.",
  daily_limit: "That's over the most you can tip in 24 hours.",
  insufficient_funds: "Your wallet doesn't have enough. Add money or pay by card.",
  wallet_frozen: "Your wallet is frozen. Contact support.",
  recipient_wallet_frozen: "This person's wallet is frozen, so they can't receive tips right now.",
  bad_method: "Pick wallet or card.",
  tips_paused: "Tips are paused on MAJH for now. They will come back once our payment partner approves them.",
  wallet_tips_paused: "Tips from MAJH wallets are paused for now.",
  card_tips_paused: "Tips by card are paused for now.",
}

export function tipReason(r: unknown, extra?: { min?: number; max?: number; room?: number }): string {
  if (r === "bad_amount" && extra?.min !== undefined && extra?.max !== undefined) return `Tips are from ${usd(extra.min)} to ${usd(extra.max)}.`
  if (r === "daily_limit" && extra?.room !== undefined) return `You can tip ${usd(extra.room)} more in the next 24 hours.`
  return (typeof r === "string" && REASONS[r]) || "That didn't work. Try again."
}

export const TIP_STATUS: Record<string, string> = {
  awaiting_payment: "Waiting for payment",
  held: "Held for payout",
  available: "In your wallet",
  cancelled: "Cancelled",
  reversed: "Taken back",
}
