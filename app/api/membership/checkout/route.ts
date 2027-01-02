import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { createMembershipPaymentLink, squareConfigured } from "@/lib/square"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  POST /api/membership/checkout {tier, period} (migration 261): a member buys or renews a paid tier online. membership_checkout_start decides
  (the member's own session: switch, tier on sale, the program's provider from payment_provider_for('membership', ...), the quoted total) and
  reuses an open checkout for the same tier and period. Then MAJH's Square opens a payment link for exactly that total.
*/
const REASON: Record<string, string> = {
  sign_in: "Sign in first.", switched_off: "Memberships are switched off right now.", not_found: "That tier isn't on sale.",
  not_on_sale: "That tier has no price for that period.", pay_at_counter: "This membership is paid at the venue's counter.",
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: REASON.sign_in }, { status: 401 })
  const body = (await request.json().catch(() => ({}))) as { tier?: string; period?: string }
  const tier = String(body.tier ?? ""), period = String(body.period ?? "")
  if (!/^[0-9a-f-]{36}$/.test(tier) || !["month", "year"].includes(period)) return NextResponse.json({ ok: false, error: "Pick a tier and a period." }, { status: 400 })
  const { data } = await supabase.rpc("membership_checkout_start", { p_tier: tier, p_period: period })
  const c = data as { ok: boolean; reason?: string; checkout: string; url: string | null; total_cents: number; tax_cents?: number; tier: string; period: string; program?: string; provider: string } | null
  if (!c?.ok) return NextResponse.json({ ok: false, error: REASON[c?.reason ?? ""] ?? "That membership can't be bought online right now." }, { status: 409 })
  if (c.url) return NextResponse.json({ ok: true, url: c.url })
  if (c.provider !== "square" || !squareConfigured()) return NextResponse.json({ ok: false, error: "Card payment isn't available right now. Pay at a MAJH venue's counter." }, { status: 503 })
  try {
    const link = await createMembershipPaymentLink({
      checkoutId: c.checkout, program: c.program ?? "MAJH Membership", tier: c.tier, period: c.period, totalCents: c.total_cents, taxCents: c.tax_cents ?? 0,
      redirectUrl: `${siteUrl()}/api/membership/checkout/square-return?checkout=${c.checkout}`, buyerEmail: user.email ?? null,
    })
    const { data: saved } = await createAdminClient().rpc("membership_checkout_square_link", { p_checkout: c.checkout, p_link: link.id, p_square_order: link.squareOrderId, p_url: link.url })
    if (!(saved as { ok?: boolean } | null)?.ok) return NextResponse.json({ ok: false, error: "This checkout is already paid or closed." }, { status: 409 })
    return NextResponse.json({ ok: true, url: link.url })
  } catch (err) {
    console.error("[membership-checkout] square", err)
    return NextResponse.json({ ok: false, error: "Square didn't open a checkout. Try again in a minute." }, { status: 502 })
  }
}
