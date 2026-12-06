"use server"

import { createAdminClient, createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"

import { MAJH_EVENTS_TENANT_ID, withTenant } from "@/lib/tenant-brands"

export async function placeOnlineOrder(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: "You must be signed in to place an order" }
  }

  const itemsJson = formData.get("items") as string
  const items: Array<{ id: string; quantity: number; price_cents: number }> = JSON.parse(itemsJson)
  const pointsToRedeem = parseInt(formData.get("points_redeem") as string) || 0
  const notes = formData.get("notes") as string | null

  if (items.length === 0) {
    return { error: "Cart is empty" }
  }

  // Validate prices server-side
  const { data: menuItems } = await supabase
    .from("menu_items")
    .select("id, price_cents, is_available")
    .in("id", items.map((i) => i.id))

  if (!menuItems) return { error: "Failed to validate items" }

  const validatedItems = items.map((item) => {
    const dbItem = menuItems.find((m) => m.id === item.id)
    if (!dbItem || !dbItem.is_available) throw new Error(`Item ${item.id} is unavailable`)
    return { ...item, price_cents: dbItem.price_cents } // Use server price
  })

  const subtotal = validatedItems.reduce((sum, i) => sum + i.price_cents * i.quantity, 0)

  // Validate points redemption. Only REDEEMABLE points can be spent
  // (REWARDS-001 §5.3, §7.7): purchase points stay pending until the
  // accountant's valuation is approved, and profiles.points_balance counts
  // them too. 100 points = $1, so 1 point = 1 cent of discount.
  let discountCents = 0
  if (pointsToRedeem > 0) {
    const { data: rewards } = await supabase.rpc("my_rewards")
    const redeemable = Number((rewards as { redeemable?: number } | null)?.redeemable ?? 0)
    discountCents = Math.max(0, Math.min(pointsToRedeem, redeemable, Math.floor(subtotal / 2)))
  }

  const total = subtotal - discountCents

  // Create order
  const { data: order, error } = await supabase
    .from("orders")
    .insert({
      tenant_id: MAJH_EVENTS_TENANT_ID,
      customer_id: user.id,
      order_number: "",
      status: "pending",
      type: "online",
      subtotal_cents: subtotal,
      discount_cents: discountCents,
      total_cents: total,
      points_redeemed: pointsToRedeem > 0 ? discountCents : 0,
      payment_method: "stripe",
      payment_status: "pending",
      notes,
    })
    .select()
    .single()

  if (error || !order) {
    return { error: error?.message || "Failed to create order" }
  }

  // Insert order items
  const orderItems = validatedItems.map((i) => ({
    order_id: order.id,
    menu_item_id: i.id,
    quantity: i.quantity,
    unit_price_cents: i.price_cents,
    total_cents: i.price_cents * i.quantity,
  }))

  await supabase.from("order_items").insert(withTenant(orderItems, MAJH_EVENTS_TENANT_ID))

  // Deduct points if used. The points ledger is the record and the database
  // keeps points_balance in step with it (migration 091); a balance is never
  // edited by hand, and a redemption that would go below zero is refused.
  if (discountCents > 0) {
    const { error: pointsError } = await supabase.from("points_transactions").insert({
      tenant_id: MAJH_EVENTS_TENANT_ID,
      user_id: user.id,
      order_id: order.id,
      amount: -discountCents,
      type: "redemption",
      description: `Redeemed for order ${order.order_number}`,
    })
    if (pointsError) {
      // The discount was given on the strength of these points. If they could
      // not be spent (spent elsewhere a moment ago, say), the order must not
      // stand with a discount nobody paid for: cancel it and say why.
      console.error("[shop] points redemption refused; cancelling order", order.id, pointsError.message)
      await createAdminClient()
        .from("orders")
        .update({ status: "cancelled", notes: `Cancelled: points could not be spent (${pointsError.message})` })
        .eq("id", order.id)
      return { error: "Your points could not be applied, so the order was not placed. Please try again." }
    }
  }

  // Decrement inventory
  for (const item of validatedItems) {
    const { data: inv } = await supabase
      .from("inventory")
      .select("quantity_on_hand, track_inventory")
      .eq("menu_item_id", item.id)
      .single()

    if (inv?.track_inventory) {
      await supabase
        .from("inventory")
        .update({ quantity_on_hand: Math.max(0, inv.quantity_on_hand - item.quantity) })
        .eq("menu_item_id", item.id)
    }
  }

  revalidatePath("/bar-cafe")
  revalidatePath("/dashboard/orders")

  return { success: true, orderNumber: order.order_number, orderId: order.id }
}
