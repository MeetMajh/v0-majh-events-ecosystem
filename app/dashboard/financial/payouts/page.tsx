import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { activeBusiness } from "@/lib/business"
import { walletView } from "@/lib/financial/wallet-view"
import { PayoutsManager } from "@/components/financial/payouts-manager"

export const metadata = {
  title: "Payouts | Financial Dashboard | MAJH Events",
  description: "Request withdrawals and manage payouts",
}

export default async function PayoutsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect("/auth/login")

  // The person's own balance and withdrawals (lib/financial/wallet-view.ts).
  const business = await activeBusiness(supabase)
  const wallet = await walletView(supabase, user.id, 100)
  const withdrawals = wallet.transactions.filter((t) => t.transaction_type === "withdrawal").slice(0, 20)

  // Get payout methods
  const { data: payoutMethods } = await supabase
    .from("payment_methods")
    .select("*")
    .eq("tenant_id", business?.platformTenantId ?? "00000000-0000-0000-0000-000000000000")
    .order("is_default", { ascending: false })

  return (
    <PayoutsManager
      availableBalanceCents={wallet.balanceCents}
      withdrawals={withdrawals}
      payoutMethods={payoutMethods || []}
      userId={user.id}
      tenantId={business?.platformTenantId ?? ""}
    />
  )
}
