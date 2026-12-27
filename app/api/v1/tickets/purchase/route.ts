import { NextRequest } from "next/server"
import { validateApiKey } from "@/lib/middleware/api-auth"
import { checkRateLimit } from "@/lib/middleware/rate-limit"
import { checkIdempotency, replayIdempotent, storeIdempotentResponse } from "@/lib/middleware/idempotency"
import { apiError, apiSuccess } from "@/lib/middleware/api-response"
import { getStripe } from "@/lib/stripe"
import { createAdminClient } from "@/lib/supabase/server"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

export async function POST(req: NextRequest) {
  try {
    const stripe = getStripe()
    const authResult = await validateApiKey(req)
    if (!authResult.valid) {
      return apiError("authentication_error", authResult.error || "Invalid API key")
    }

    if (!authResult.scopes?.includes("write")) {
      return apiError("authorization_error", "API key does not have write permission", { code: "permission_denied" })
    }

    if (!(await cardPaymentsAllowed())) return apiError("conflict", CARD_PAUSED_MESSAGE, { code: "card_payments_paused" })

    const rateLimitResult = await checkRateLimit(authResult.api_key_id, 30) // Lower limit for purchases
    if (!rateLimitResult.allowed) {
      return apiError("rate_limit_exceeded", "Rate limit exceeded")
    }

    // Check idempotency: a retry with the same Idempotency-Key gets the stored response back.
    const startedAt = Date.now()
    const idempotencyKey = req.headers.get("idempotency-key")
    if (idempotencyKey) {
      const cached = await checkIdempotency(req, authResult.tenant_id)
      if (cached.found) {
        return replayIdempotent(cached)
      }
    }

    const supabase = authResult.db!
    const body = await req.json()

    const {
      event_id,
      user_id,
      email,
      first_name,
      last_name,
      items, // [{ticket_type_id, quantity}]
      promo_code,
      return_url,
    } = body

    if (!event_id || !email || !items || !Array.isArray(items) || items.length === 0) {
      return apiError("invalid_request", "event_id, email, and items are required")
    }

    // Validate event
    const { data: event } = await supabase
      .from("events")
      .select("id, name, status, tenant_id")
      .eq("id", event_id)
      .eq("tenant_id", authResult.tenant_id)
      .single()

    if (!event) {
      return apiError("resource_not_found", "Event not found", { code: "not_found" })
    }

    if (event.status !== "published") {
      return apiError("invalid_request", "Event is not available for ticket sales")
    }

    // Check availability for all items first
    for (const item of items) {
      const { data: availability } = await supabase.rpc("check_ticket_availability", {
        p_ticket_type_id: item.ticket_type_id,
        p_quantity: item.quantity,
      })

      if (!availability?.available) {
        return apiError("invalid_request", availability?.error || "Tickets not available", { code: "inventory_error" })
      }
    }

    // Create order via RPC
    const { data: orderResult, error: orderError } = await supabase.rpc("create_ticket_order", {
      p_tenant_id: authResult.tenant_id,
      p_event_id: event_id,
      p_user_id: user_id || null,
      p_email: email,
      p_first_name: first_name || "",
      p_last_name: last_name || "",
      p_items: items,
      p_promo_code: promo_code || null,
      p_idempotency_key: idempotencyKey,
    })

    if (orderError || !orderResult?.success) {
      return apiError("invalid_request", orderResult?.error || orderError?.message || "Failed to create order", { code: "order_error" })
    }

    // If order is free, complete immediately
    if (orderResult.total_cents === 0) {
      // Only the server may complete an order (migration 125). The total is the database's own,
      // from create_ticket_order, so a free order is genuinely free.
      const { data: completeResult, error: completeError } = await createAdminClient().rpc("complete_ticket_order", {
        p_order_id: orderResult.order_id,
        p_stripe_session_id: null,
        p_stripe_payment_intent_id: "free_order",
        p_idempotency_key: idempotencyKey ?? `free-${orderResult.order_id}`,
      })
      if (completeError || !completeResult?.success) {
        return apiError("internal_error", completeResult?.error || completeError?.message || "Could not issue the tickets", { code: "order_error" })
      }

      const response = {
        order_id: orderResult.order_id,
        order_number: orderResult.order_number,
        status: "paid",
        total_cents: 0,
        is_free: true,
      }

      if (idempotencyKey) {
        await storeIdempotentResponse(req, authResult.tenant_id, authResult.api_key_id, { status: 201, body: response }, Date.now() - startedAt)
      }

      return apiSuccess(response, { status: 201 })
    }

    // Create Stripe Checkout Session
    const baseUrl = return_url || process.env.NEXT_PUBLIC_APP_URL || "https://majhevents.com"
    
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: email,
      line_items: await Promise.all(items.map(async (item: { ticket_type_id: string; quantity: number }) => {
        const { data: ticketType } = await supabase
          .from("ticket_types")
          .select("name, price_cents")
          .eq("id", item.ticket_type_id)
          .single()

        return {
          price_data: {
            currency: "usd",
            product_data: {
              name: ticketType?.name || "Ticket",
              description: `Ticket for ${event.name}`,
            },
            unit_amount: ticketType?.price_cents || 0,
          },
          quantity: item.quantity,
        }
      })),
      metadata: {
        type: "ticket_purchase",
        tenant_id: authResult.tenant_id,
        order_id: orderResult.order_id,
        event_id: event_id,
      },
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/checkout/cancel`,
      expires_at: Math.floor(Date.now() / 1000) + 1800, // 30 minutes
    })

    // Update order with Stripe session ID
    await supabase
      .from("ticket_orders")
      .update({ 
        stripe_checkout_session_id: session.id,
        status: "processing",
      })
      .eq("id", orderResult.order_id)

    const response = {
      order_id: orderResult.order_id,
      order_number: orderResult.order_number,
      status: "processing",
      subtotal_cents: orderResult.subtotal_cents,
      fees_cents: orderResult.fees_cents,
      discount_cents: orderResult.discount_cents,
      total_cents: orderResult.total_cents,
      checkout_url: session.url,
      checkout_session_id: session.id,
      expires_at: new Date(Date.now() + 1800000).toISOString(),
    }

    if (idempotencyKey) {
      await storeIdempotentResponse(req, authResult.tenant_id, authResult.api_key_id, { status: 201, body: response }, Date.now() - startedAt)
    }

    return apiSuccess(response, { status: 201 })
  } catch (error) {
    console.error("[API] Ticket Purchase error:", error)
    return apiError("internal_error", "An unexpected error occurred")
  }
}
