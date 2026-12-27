import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { getStripe } from "@/lib/stripe"
import { siteUrl } from "@/lib/site-url"
import { syncStoreAccount } from "@/lib/stores/payments"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/payments { store, action: "connect" | "refresh" } (migration 220)
  connect: a store owner who is an admin of the store's business (or a platform admin) opens the business's own Stripe
  account (Standard) the first time, then gets Stripe's onboarding link. The person fills in their business and bank details
  on Stripe's own pages; MAJH never sees them. refresh: reads the account back from Stripe and saves its status.
*/
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { store?: string; action?: string } | null
  if (!body?.store || !["connect", "refresh"].includes(body.action ?? "")) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  if (!(await cardPaymentsAllowed())) return NextResponse.json({ ok: false, reason: CARD_PAUSED_MESSAGE }, { status: 409 })
  const { data, error } = await supabase.rpc("store_payments_connect_target", { p_store: body.store })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const t = data as { ok: boolean; reason?: string; tenant?: string; account?: string | null; business_name?: string; store_name?: string; country?: string; website?: string | null }
  if (!t?.ok) return NextResponse.json(t, { status: 403 })

  try {
    if (body.action === "refresh") {
      if (!t.account) return NextResponse.json({ ok: false, reason: "no_account" }, { status: 400 })
      const a = await syncStoreAccount(t.account)
      return NextResponse.json({ ok: true, charges_enabled: a.charges_enabled, details_submitted: a.details_submitted })
    }

    const stripe = getStripe()
    let accountId = t.account ?? null
    if (!accountId) {
      const website = t.website && /^https:\/\//.test(t.website) ? t.website : undefined
      const account = await stripe.accounts.create({
        type: "standard",
        country: t.country || "US",
        email: user.email ?? undefined,
        business_profile: { name: t.business_name ?? t.store_name, url: website, mcc: "5945" },
        metadata: { majh_business: t.tenant!, majh_store: body.store, opened_by: user.id },
      }, { idempotencyKey: `store_connect_${t.tenant}` })
      accountId = account.id
      const { data: saved, error: saveError } = await createAdminClient().rpc("business_payment_account_save", {
        p_tenant: t.tenant, p_account: accountId, p_user: user.id, p_country: t.country || "US", p_live: (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_live"),
      })
      const s = saved as { ok: boolean; reason?: string } | null
      if (saveError || !s?.ok) return NextResponse.json({ ok: false, reason: saveError?.message ?? s?.reason ?? "save_failed" }, { status: 409 })
    }
    const back = `${siteUrl()}/dashboard/store/${body.store}?tab=retail`
    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${back}&payments=retry`,
      return_url: `${back}&payments=returned`,
      type: "account_onboarding",
    })
    return NextResponse.json({ ok: true, url: link.url })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Stripe error"
    return NextResponse.json({ ok: false, reason: `Stripe couldn't open the account: ${msg}` }, { status: 502 })
  }
}
