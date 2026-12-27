import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { siteUrl } from "@/lib/site-url"
import { CARD_PAUSED_MESSAGE } from "@/lib/card-payments"
import { STORE_ADAPTERS } from "@/lib/payments/store-checkout"

export const dynamic = "force-dynamic"

/*
  POST /api/stores/checkout { store, items: [{product, qty}], method: "wallet" | "card" } (migrations 202, 225, 229)
  The order is priced and recorded by public.store_order_place with the buyer's own session (tax from the store's tax place,
  stock reserved). Wallet orders are paid and booked inside that one call. For a card, the provider layer decides who takes it
  (public.store_card_provider -> payment_provider_for('store_checkout', business): MAJH's Square for MAJH's own stores, Stripe for
  others while it runs) and that provider's adapter (lib/payments/store-checkout.ts) makes the hosted checkout page. With no
  provider running, card is refused before any order is made.
*/
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { store?: string; items?: Array<{ product: string; qty: number }>; method?: string } | null
  if (!body?.store || !Array.isArray(body.items) || !["wallet", "card"].includes(body.method ?? "")) {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 })
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })

  let adapter = null as (typeof STORE_ADAPTERS)[string] | null
  if (body.method === "card") {
    const { data: prov } = await supabase.rpc("store_card_provider", { p_store: body.store })
    adapter = prov ? STORE_ADAPTERS[prov as string] ?? null : null
    if (!adapter || !adapter.configured()) return NextResponse.json({ ok: false, reason: CARD_PAUSED_MESSAGE }, { status: 409 })
  }
  const { data, error } = await supabase.rpc("store_order_place", {
    p_store: body.store,
    p_items: body.items.map((i) => ({ product: i.product, qty: Math.trunc(Number(i.qty)) })),
    p_method: body.method,
  })
  if (error) return NextResponse.json({ ok: false, reason: error.message }, { status: 400 })
  const placed = data as { ok: boolean; reason?: string; order?: string; number?: string; status?: string; total_cents?: number; tax_cents?: number
    store_name?: string; slug?: string; lines?: Array<{ name: string; qty: number; unit_price_cents: number }> }
  if (!placed?.ok) return NextResponse.json(placed ?? { ok: false }, { status: 400 })
  if (body.method === "wallet" || !adapter) return NextResponse.json(placed)

  const origin = request.headers.get("origin") || siteUrl()
  const r = await adapter.startCheckout({ placed, storeId: body.store, origin, user })
  if (!r.ok) return NextResponse.json({ ok: false, reason: r.reason }, { status: r.status })
  return NextResponse.json({ ...placed, url: r.url })
}
