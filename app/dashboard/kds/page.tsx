import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { activeBusiness } from "@/lib/business"
import { NoBusiness } from "@/components/business/no-business"
import { KdsBoard } from "@/components/kds/kds-board"

export const metadata = { title: "Kitchen Display - MAJH EVENTS" }
export const dynamic = "force-dynamic"

/**
 * Kitchen display: the open orders the till (POS) placed for this business, live.
 * It reads the same orders and order lines the POS writes (migration 110), so there is one
 * order, one set of lines, one stock change — the KDS only moves lines along
 * (queued -> preparing -> ready -> served), and the order's status follows.
 */
export default async function KdsPage({ searchParams }: { searchParams: Promise<{ station?: string }> }) {
  await requireStaff("staff")
  const { station } = await searchParams
  const supabase = await createClient()
  const business = await activeBusiness(supabase)
  if (!business) return <NoBusiness what="the kitchen display" />
  const { data } = await supabase.rpc("kds_board", { p_tenant: business.tenantId, p_station: station ?? null })
  return <KdsBoard tenantId={business.tenantId} businessName={business.name} station={station ?? null} initial={(data as any[]) ?? []} />
}
