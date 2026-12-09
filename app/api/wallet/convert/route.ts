import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"

/**
 * Convert wallet balance into MAJH Points (migration 123, D-022).
 *
 * Any amount, including a balance under the $10 cash minimum. 100 points = $1 (one cent buys one
 * point). One way only: points never turn back into cash. The database does it all in one
 * transaction (public.convert_wallet_to_points): locks the wallet, debits it, records the
 * conversion, and issues the points at face value, spendable at once.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const amountCents = Math.round(Number(body.amountCents))
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return NextResponse.json({ message: "Enter an amount to convert" }, { status: 400 })
  }

  const { data, error } = await supabase.rpc("convert_wallet_to_points", { p_amount_cents: amountCents })
  if (error) {
    return NextResponse.json({ message: error.message }, { status: 500 })
  }
  const out = data as { ok: boolean; message?: string; points?: number; balance_cents?: number }
  if (!out?.ok) {
    return NextResponse.json({ message: out?.message || "Conversion failed" }, { status: 400 })
  }
  return NextResponse.json({
    message: `Added ${out.points?.toLocaleString("en-US")} MAJH Points`,
    points: out.points,
    balanceCents: out.balance_cents,
  })
}
