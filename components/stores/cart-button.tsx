"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { ShoppingBag } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { CART_EVENT } from "@/lib/use-saved-cart"

/* Header link to "Your carts" (migration 231), shown while any store cart has something in it. */
export function CartButton() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const load = () => void createClient().rpc("my_cart_count").then(({ data }) => setCount(typeof data === "number" ? data : 0))
    load()
    window.addEventListener(CART_EVENT, load)
    window.addEventListener("focus", load)
    return () => { window.removeEventListener(CART_EVENT, load); window.removeEventListener("focus", load) }
  }, [])
  if (count <= 0) return null
  return (
    <Link href="/dashboard/carts" className="relative inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-muted" aria-label={`Your carts: ${count} item${count === 1 ? "" : "s"}`}>
      <ShoppingBag className="h-5 w-5" />
      <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-semibold leading-5 text-primary-foreground">{count > 99 ? "99+" : count}</span>
    </Link>
  )
}
