"use server"

import { createAdminClient, createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { stripe } from "@/lib/stripe"
import { siteUrl } from "@/lib/site-url"

import { withTenant } from "@/lib/tenant-brands"
import { homeBusinessTenantId } from "@/lib/business"
import { CARD_PAUSED_MESSAGE, cardPaymentsAllowed } from "@/lib/card-payments"

export async function placeOnlineOrder(formData: FormData): Promise<
  { success: true; orderNumber: string; orderId: string; checkoutUrl: string | null } | { success?: false; error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: "You must be signed in to place an order" }
  }
  if (!(await cardPaymentsAllowed())) return { error: CARD_PAUSED_MESSAGE }

  const items: Array<{ id: string; quantity: number; notes?: string }> = JSON.parse((formData.get("items") as string) || "[]")
  if (items.length === 0) return { error: "Cart is empty" }
  const pointsToRedeem = parseInt(formData.get("points_redeem") as string) || 0
  const notes = (formData.get("notes") as string | null) ?? null

  // One database step records the order at menu prices (public.shop_place_order, migration 111).
  // Customers cannot write orders directly (that was refused, so no shop order ever stood), and the
  // order is not paid, sent to the kitchen or taken from stock until Stripe confirms payment.
  const tenantId = await homeBusinessTenantId()
  const { data: placed, error } = await supabase.rpc("shop_place_order", {
    p_tenant: tenantId,
    p_items: items.map((i) => ({ menu_item_id: i.id, quantity: i.quantity, notes: i.notes ?? null })),
    p_points: pointsToRedeem,
    p_notes: notes,
  })
  if (error || !placed) return { error: error?.message ?? "The order could not be placed" }
  const order = placed as { order_id: string; order_number: string; total_cents: number; discount_cents: number }

  const origin = (await headers()).get("origin") || siteUrl()
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: user.email ?? undefined,
    line_items: [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: `Order ${order.order_number}`,
            description: order.discount_cents > 0 ? `Includes a $${(order.discount_cents / 100).toFixed(2)} points discount` : undefined,
          },
          unit_amount: order.total_cents,
        },
        quantity: 1,
      },
    ],
    metadata: { type: "shop_order", order_id: order.order_id, tenant_id: tenantId, user_id: user.id },
    success_url: `${origin}/dashboard/orders?paid=${encodeURIComponent(order.order_number)}`,
    cancel_url: `${origin}/bar-cafe?cancelled=${encodeURIComponent(order.order_number)}`,
    expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
  })

  revalidatePath("/bar-cafe")
  revalidatePath("/dashboard/orders")
  return { success: true, orderNumber: order.order_number, orderId: order.order_id, checkoutUrl: session.url }
}
