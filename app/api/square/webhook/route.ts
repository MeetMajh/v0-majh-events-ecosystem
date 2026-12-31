import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { confirmConnectOrder, squareWebhookValid } from "@/lib/square-connect"
import { confirmSquareOrder } from "@/lib/square"

export const dynamic = "force-dynamic"

/*
  POST /api/square/webhook (migration 253): Square's signed notices (SQUARE_WEBHOOK_SIGNATURE_KEY).
  oauth.authorization.revoked -> the store disconnected MAJH in Square (square_revoked). payment.updated -> confirm the matching store order
  at once (the same check the return page and the 5-minute sweep make; nothing is trusted from the notice itself). Others are acknowledged.
*/
type Notice = { type?: string; merchant_id?: string; data?: { object?: { payment?: { order_id?: string; status?: string } } } }

export async function POST(request: Request) {
  const raw = await request.text()
  if (!squareWebhookValid(raw, request.headers.get("x-square-hmacsha256-signature"))) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }
  const n = JSON.parse(raw || "{}") as Notice
  const admin = createAdminClient()
  try {
    if (n.type === "oauth.authorization.revoked" && n.merchant_id) {
      await admin.rpc("square_revoked", { p_merchant: n.merchant_id })
    } else if (n.type === "payment.updated" && n.data?.object?.payment?.status === "COMPLETED" && n.data.object.payment.order_id) {
      const { data: o } = await admin.from("store_orders").select("id, charge_route, square_order_id")
        .eq("square_order_id", n.data.object.payment.order_id).maybeSingle()
      if (o?.charge_route === "square_connect") await confirmConnectOrder(o.id)
      else if (o?.charge_route === "square" && o.square_order_id) await confirmSquareOrder(o.id, o.square_order_id)
    }
  } catch (err) {
    console.error("[square webhook]", n.type, err)
  }
  return NextResponse.json({ ok: true })
}
