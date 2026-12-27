"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/* Browser side of lib/card-payments.ts: null while loading, then whether `stripe_payments` runs (migration 223). */
export const CARD_PAUSED_TEXT =
  "Card payments are paused on MAJH while we move to a new payment provider. Pay at the store or to the event's organiser for now; your points and any wallet balance still work."

export function useCardPayments(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void createClient().rpc("card_payments_running").then(({ data, error }) => { if (live) setOn(!error && data === true) })
    return () => { live = false }
  }, [])
  return on
}
