import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"
import { siteUrl } from "@/lib/site-url"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

export const dynamic = "force-dynamic"

/*
  POST /api/tips/checkout { recipient, amount_cents, message, anonymous, board, return_path } (migration 211)
  The tip is checked and recorded by public.tip_card_start with the tipper's own session (opt-in, 18+, limits). Stripe
  Checkout charges exactly the tip; the webhook (metadata type "tip") reads Stripe's real fee and calls tip_card_paid,
  which holds the tip for payout. MAJH takes no fee on tips.
*/
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    recipient?: string; amount_cents?: number; message?: string | null; anonymous?: boolean; board?: string | null; return_path?: string
  } | null
  if (!body?.recipient || !Number.isInteger(body.amount_cents)) return NextResponse.json({ ok: false, reason: "bad_amount" }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })
  if (!(await cardPaymentsAllowed())) return NextResponse.json({ ok: false, reason: CARD_PAUSED_MESSAGE }, { status: 409 })

  const { data, error } = await supabase.rpc("tip_card_start", {
    p_recipient: body.recipient, p_amount_cents: body.amount_cents, p_message: body.message ?? null,
    p_anonymous: !!body.anonymous, p_board: body.board ?? null,
  })
  const started = data as { ok: boolean; reason?: string; tip_id?: string; number?: string; amount_cents?: number; recipient_name?: string | null } | null
  if (error || !started?.ok) return NextResponse.json(started ?? { ok: false, reason: error?.message }, { status: 400 })

  const admin = createAdminClient()
  const origin = request.headers.get("origin") || siteUrl()
  // Only send the viewer back to a page on this site.
  const back = typeof body.return_path === "string" && body.return_path.startsWith("/") && !body.return_path.startsWith("//") ? body.return_path : `/tip/${body.recipient}`
  const sep = back.includes("?") ? "&" : "?"
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: user.email ?? undefined,
      line_items: [{ price_data: { currency: "usd", product_data: { name: `Tip for ${started.recipient_name ?? "a MAJH streamer"}` },
        unit_amount: started.amount_cents! }, quantity: 1 }],
      payment_intent_data: { description: `MAJH tip ${started.number}`, metadata: { type: "tip", tip_id: started.tip_id! } },
      metadata: { type: "tip", tip_id: started.tip_id!, user_id: user.id },
      success_url: `${origin}${back}${sep}tipped=${encodeURIComponent(started.number!)}`,
      cancel_url: `${origin}${back}${sep}tip_cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    }, { idempotencyKey: `tip_${started.tip_id}` })
    if (session.amount_total !== started.amount_cents) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined)
      await admin.rpc("tip_card_expired", { p_session: session.id })
      return NextResponse.json({ ok: false, reason: "card_total_mismatch" }, { status: 500 })
    }
    const { data: linked } = await admin.rpc("tip_card_session", { p_tip: started.tip_id, p_session: session.id })
    if (!(linked as { ok?: boolean } | null)?.ok) return NextResponse.json({ ok: false, reason: "not_awaiting" }, { status: 409 })
    return NextResponse.json({ ok: true, url: session.url, number: started.number })
  } catch (err) {
    console.error("[tips] card checkout failed", err)
    return NextResponse.json({ ok: false, reason: "card_unavailable" }, { status: 502 })
  }
}
