"use client"

import Link from "next/link"
import { useState } from "react"
import { Store, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { createClient } from "@/lib/supabase/client"
import { CART_EVENT } from "@/lib/use-saved-cart"

/* "Your carts" (migration 231): change amounts or remove items here; "Check out" opens the store's own checkout. */
export type SavedCart = {
  store: { id: string; name: string; slug: string; logo_url: string | null; checkout: boolean; card: boolean }
  updated_at: string
  items: Array<{ product: string; name: string; image_url: string | null; qty: number; price_cents: number; line_cents: number; delivery: string; buyable: boolean }>
  subtotal_cents: number
  count: number
}
const money = (c: number) => `$${(c / 100).toFixed(2)}`

export function YourCarts({ initial }: { initial: SavedCart[] }) {
  const [carts, setCarts] = useState(initial)
  const [busy, setBusy] = useState<string | null>(null)

  async function change(cart: SavedCart, product: string, qty: number) {
    setBusy(cart.store.id)
    const items = cart.items.map((i) => ({ product: i.product, qty: i.product === product ? qty : i.qty })).filter((i) => i.qty > 0)
    const supabase = createClient()
    await supabase.rpc("store_cart_save", { p_store: cart.store.id, p_items: items })
    const { data } = await supabase.rpc("my_carts")
    setCarts((data as SavedCart[] | null) ?? [])
    window.dispatchEvent(new Event(CART_EVENT))
    setBusy(null)
  }

  if (carts.length === 0) {
    return (
      <Card><CardContent className="space-y-2 p-6 text-sm">
        <p>Your carts are empty.</p>
        <Button asChild size="sm" variant="outline"><Link href="/stores">Browse stores</Link></Button>
      </CardContent></Card>
    )
  }
  return (
    <div className="space-y-3">
      {carts.map((c) => {
        const blocked = c.items.filter((i) => !i.buyable)
        return (
          <Card key={c.store.id}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base"><Store className="h-4 w-4" />{c.store.name} <Badge variant="outline">{c.count} item{c.count === 1 ? "" : "s"}</Badge></CardTitle>
              <CardDescription>Updated {new Date(c.updated_at).toLocaleString()}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {c.items.map((i) => (
                <div key={i.product} className="flex flex-wrap items-center gap-2 border-b pb-2 last:border-0">
                  <div className="flex-1">
                    <p className="font-medium">{i.name}</p>
                    <p className="text-xs text-muted-foreground">{money(i.price_cents)} each{i.delivery === "digital" ? " · download" : " · pickup"}{i.buyable ? "" : " · not available right now"}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="outline" className="h-7 w-7 p-0" disabled={busy === c.store.id} onClick={() => change(c, i.product, i.qty - 1)} aria-label={`One less ${i.name}`}>−</Button>
                    <span className="w-6 text-center tabular-nums">{i.qty}</span>
                    <Button size="sm" variant="outline" className="h-7 w-7 p-0" disabled={busy === c.store.id || i.qty >= 20} onClick={() => change(c, i.product, i.qty + 1)} aria-label={`One more ${i.name}`}>+</Button>
                  </div>
                  <span className="w-20 text-right tabular-nums">{money(i.line_cents)}</span>
                  <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy === c.store.id} onClick={() => change(c, i.product, 0)} aria-label={`Remove ${i.name}`}><Trash2 className="h-3 w-3" /></Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <p className="flex-1">Subtotal <span className="font-semibold">{money(c.subtotal_cents)}</span> <span className="text-xs text-muted-foreground">(sales tax is added at checkout)</span></p>
                {c.store.checkout
                  ? <Button asChild size="sm"><Link href={`/stores/${c.store.slug}#shop`}>Check out at {c.store.name}</Link></Button>
                  : <span className="text-xs text-muted-foreground">This store isn&apos;t taking online orders right now.</span>}
              </div>
              {blocked.length > 0 && <p className="text-xs text-amber-600">{blocked.map((b) => b.name).join(", ")} can&apos;t be bought right now (sold out or no longer listed). Remove it or wait for a restock.</p>}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
