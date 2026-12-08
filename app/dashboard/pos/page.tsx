import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { PosTerminal } from "@/components/pos/pos-terminal"
import { activeBusiness } from "@/lib/business"
import { NoBusiness } from "@/components/business/no-business"

export const metadata = { title: "POS Terminal - MAJH EVENTS" }

export default async function PosPage() {
  await requireStaff("staff")
  const supabase = await createClient()
  const business = await activeBusiness(supabase)
  if (!business) return <NoBusiness what="the till" />

  const { data: categories } = await supabase
    .from("categories")
    .select("*")
    .eq("is_active", true)
    .eq("tenant_id", business.tenantId)
    .order("sort_order")

  const { data: menuItems } = await supabase
    .from("menu_items")
    .select("*, categories(name, slug), inventory(quantity_on_hand, track_inventory)")
    .eq("is_available", true)
    .eq("tenant_id", business.tenantId)
    .order("sort_order")

  return (
    <PosTerminal
      categories={categories ?? []}
      menuItems={menuItems ?? []}
    />
  )
}
