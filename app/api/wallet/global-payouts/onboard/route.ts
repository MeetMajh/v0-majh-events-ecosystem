import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { recipientFormUrl, recipientStatus } from "@/lib/payouts/global"

/**
 * Stripe sends the player here when their single-use setup link has expired or was already used
 * (`refresh_url`, lib/payouts/global.ts). Authenticate them, then make a fresh link and redirect.
 */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${origin}/auth/login?next=/dashboard/financials/withdraw`)

  const admin = createAdminClient()
  const { data: p } = await admin
    .from("profiles")
    .select("stripe_recipient_account_id")
    .eq("id", user.id)
    .single()
  if (!p?.stripe_recipient_account_id) return NextResponse.redirect(`${origin}/dashboard/financials/withdraw`)

  try {
    const status = await recipientStatus(p.stripe_recipient_account_id)
    await admin.from("profiles").update({ stripe_recipient_status: status }).eq("id", user.id)
    if (status === "ready") return NextResponse.redirect(`${origin}/dashboard/financials/withdraw?payout_setup=done`)
    const url = await recipientFormUrl(p.stripe_recipient_account_id, origin, status === "restricted")
    return NextResponse.redirect(url)
  } catch (e) {
    console.error("[Global Payouts] refresh link failed:", e)
    return NextResponse.redirect(`${origin}/dashboard/financials/withdraw?payout_setup=error`)
  }
}
