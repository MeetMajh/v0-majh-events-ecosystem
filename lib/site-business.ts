import "server-only"
import { createClient } from "@/lib/supabase/server"

/** The seller's name, address and contact details, and the platform rules the refund page quotes (site_business_info, migration 267). */
export type SiteBusiness = {
  legal_name: string | null; address: string | null; email: string | null; phone: string | null
  rules: { hold_days: number; no_show_grace_minutes: number; download_limit: number; download_link_minutes: number; membership_grace_days: number }
}

export async function siteBusiness(): Promise<SiteBusiness> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("site_business_info")
  return (data as SiteBusiness | null) ?? {
    legal_name: "MAJH EVENTS LLC", address: null, email: null, phone: null,
    rules: { hold_days: 3, no_show_grace_minutes: 20, download_limit: 20, download_link_minutes: 15, membership_grace_days: 3 },
  }
}
