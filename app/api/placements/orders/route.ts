import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { createSponsorshipPaymentLink, squareConfigured } from "@/lib/square"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  POST /api/placements/orders {order} (migration 245): a sponsor pays one of its placement orders by card. Which provider takes it is
  sponsorship_payment_provider() (rows: Square first, then MAJH finance by hand). Only the sponsor's own team (sponsor_placement_orders
  answers for members only) and only an order still awaiting payment. The same order always gets the same Square checkout.
*/
const LABEL: Record<string, string> = { streamer_month: "one streamer, 30 days", event_night: "one event night", network_package: "network package, 30 days" }

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 })
  const body = (await request.json().catch(() => ({}))) as { order?: string }
  const orderId = String(body.order ?? "")
  if (!/^[0-9a-f-]{36}$/.test(orderId)) return NextResponse.json({ ok: false, error: "Pick an order." }, { status: 400 })

  const admin = createAdminClient()
  const { data: o } = await admin.from("placement_orders").select("id, number, sponsor_id, scope, status, price_cents, checkout_url, square_order_id").eq("id", orderId).maybeSingle()
  if (!o) return NextResponse.json({ ok: false, error: "That order doesn't exist." }, { status: 404 })
  const { data: mine } = await supabase.rpc("sponsor_placement_orders", { p_sponsor: o.sponsor_id })
  if (!Array.isArray(mine) || !(mine as Array<{ id: string }>).some((x) => x.id === o.id)) {
    return NextResponse.json({ ok: false, error: "Only this sponsor's team can pay its orders." }, { status: 403 })
  }
  if (o.status !== "awaiting_payment") return NextResponse.json({ ok: false, error: "This order is already paid or closed." }, { status: 409 })
  if (o.checkout_url && o.square_order_id) return NextResponse.json({ ok: true, url: o.checkout_url })

  const { data: provider } = await supabase.rpc("sponsorship_payment_provider")
  const p = provider as { ok: boolean; provider: string | null } | null
  if (p?.provider !== "square" || !squareConfigured()) {
    return NextResponse.json({ ok: false, error: "Card payment isn't available right now. Pay by bank transfer: the instructions are on the order." }, { status: 503 })
  }
  const { data: sponsor } = await admin.from("sponsors").select("name").eq("id", o.sponsor_id).maybeSingle()
  try {
    const link = await createSponsorshipPaymentLink({
      orderId: o.id, number: o.number, sponsorName: sponsor?.name ?? "Sponsor", label: LABEL[o.scope] ?? o.scope, priceCents: o.price_cents,
      redirectUrl: `${siteUrl()}/api/placements/orders/square-return?order=${o.id}`, buyerEmail: user.email ?? null,
    })
    const { data: saved } = await admin.rpc("placement_order_square_link", { p_order: o.id, p_link: link.id, p_square_order: link.squareOrderId, p_url: link.url })
    if (!(saved as { ok?: boolean } | null)?.ok) return NextResponse.json({ ok: false, error: "This order is already paid or closed." }, { status: 409 })
    return NextResponse.json({ ok: true, url: link.url })
  } catch (err) {
    console.error("[placement-orders] square", err)
    return NextResponse.json({ ok: false, error: "Square didn't open a checkout. Try again in a minute, or pay by bank transfer." }, { status: 502 })
  }
}
