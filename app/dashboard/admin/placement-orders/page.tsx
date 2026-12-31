import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { PlacementOrdersAdmin } from "@/components/overlay/placement-orders"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sponsorship orders | MAJH" }

/* /dashboard/admin/placement-orders: platform admins record bank payments, settle and refund paid sponsor placements (migration 245). */
export default async function PlacementOrdersPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/placement-orders")
  const { data } = await supabase.rpc("placement_orders_admin")
  if (!data) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="Sponsorship payments, settlements and refunds are handled by MAJH platform admins." backHref="/dashboard" /></div>
  }
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Sponsorship orders</h1>
        <p className="text-sm text-muted-foreground">
          What sponsors bought, what MAJH Events received, and each streamer&apos;s share. Shares are worked out on verified views when an order ends
          and reach streamers&apos; wallets after the refund window. Related-party money (the founder&apos;s pilot sponsorship) is booked as owner contributions and kept out of the totals of outside sponsors.
        </p>
      </div>
      <PlacementOrdersAdmin data={data as Parameters<typeof PlacementOrdersAdmin>[0]["data"]} />
    </div>
  )
}
