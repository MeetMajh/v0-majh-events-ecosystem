"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/*
  A store cart kept on the buyer's account (migration 231): loaded from store_cart(store) and saved with store_cart_save
  (the whole cart, a moment after the last change). Every save tells the page header ("majh:cart" event) so the cart
  count stays right. Signed-out visitors keep the cart in the page only (buying needs sign-in anyway).
*/
export type Cart = Record<string, number>
export const CART_EVENT = "majh:cart"

export function useSavedCart(storeId: string | null, signedIn: boolean): [Cart, (f: (c: Cart) => Cart) => void, boolean] {
  const [cart, setCartState] = useState<Cart>({})
  const [loaded, setLoaded] = useState(!signedIn)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!storeId || !signedIn) return
    let live = true
    void createClient().rpc("store_cart", { p_store: storeId }).then(({ data }) => {
      if (!live) return
      const next: Cart = {}
      for (const i of (data as Array<{ product: string; qty: number }> | null) ?? []) next[i.product] = i.qty
      setCartState(next); setLoaded(true)
    })
    return () => { live = false }
  }, [storeId, signedIn])

  const setCart = useCallback((f: (c: Cart) => Cart) => {
    setCartState((prev) => {
      const next = f(prev)
      if (storeId && signedIn) {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          const items = Object.entries(next).map(([product, qty]) => ({ product, qty }))
          void createClient().rpc("store_cart_save", { p_store: storeId, p_items: items }).then(() => window.dispatchEvent(new Event(CART_EVENT)))
        }, 400)
      }
      return next
    })
  }, [storeId, signedIn])

  return [cart, setCart, loaded]
}
