import { createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { NextRequest, NextResponse } from "next/server"

import { siteUrl } from "@/lib/site-url"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    if (!(await cardPaymentsAllowed())) return NextResponse.json({ error: CARD_PAUSED_MESSAGE }, { status: 409 })

    const body = await req.json()
    const { amount_cents, tenant_id, type } = body

    const isWalletDeposit = (type || "wallet_deposit") === "wallet_deposit"

    // A wallet is the person's own: the same limits as /dashboard/wallet, and no business needed.
    const min = isWalletDeposit ? 500 : 100
    const max = isWalletDeposit ? 50000 : 1000000
    if (!amount_cents || amount_cents < min) {
      return NextResponse.json({ error: `Minimum amount is $${(min / 100).toFixed(2)}` }, { status: 400 })
    }
    if (amount_cents > max) {
      return NextResponse.json({ error: `Maximum amount is $${(max / 100).toFixed(2)}` }, { status: 400 })
    }

    // A business is named only when the person belongs to it; a player depositing to their own
    // wallet does not need one (this used to answer 403, so players could not add funds here).
    let tenantForSession: string | null = null
    if (tenant_id) {
      const { data: membership } = await supabase
        .from("tenant_memberships")
        .select("tenant_id")
        .eq("user_id", user.id)
        .eq("tenant_id", tenant_id)
        .maybeSingle()
      if (membership) tenantForSession = tenant_id
      else if (!isWalletDeposit) {
        return NextResponse.json({ error: "Not authorized for this tenant" }, { status: 403 })
      }
    } else if (!isWalletDeposit) {
      return NextResponse.json({ error: "A business is required for this payment" }, { status: 400 })
    }

    // Get tenant info for Stripe metadata
    const { data: tenant } = tenantForSession
      ? await supabase.from("tenants").select("name, slug").eq("id", tenantForSession).maybeSingle()
      : { data: null }

    // Create Stripe Checkout Session
    const origin = req.headers.get("origin") || siteUrl()
    
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: "Wallet Deposit",
              description: `Add funds to your ${tenant?.name || "MAJH Events"} wallet`,
            },
            unit_amount: amount_cents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        type: type || "wallet_deposit",
        ...(tenantForSession ? { tenant_id: tenantForSession } : {}),
        user_id: user.id,
        amount_cents: amount_cents.toString(),
      },
      success_url: `${origin}/dashboard/financial?deposit=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/dashboard/financial?deposit=cancelled`,
    })

    return NextResponse.json({ url: session.url })
  } catch (error) {
    console.error("Failed to create checkout session:", error)
    return NextResponse.json({ error: "Failed to create checkout session" }, { status: 500 })
  }
}
