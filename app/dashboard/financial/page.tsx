import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { activeBusiness } from "@/lib/business"
import { walletView } from "@/lib/financial/wallet-view"
import { WalletDashboard } from "@/components/financial/wallet-dashboard"

export const metadata = {
  title: "Wallet | Financial Dashboard | MAJH Events",
  description: "View your wallet balance and recent activity",
}

export default async function FinancialWalletPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect("/auth/login")

  // The wallet is the person's own: wallets + financial_transactions (lib/financial/wallet-view.ts).
  // The ledger_balances / ledger_accounts tables this page read do not exist.
  const business = await activeBusiness(supabase)
  const wallet = await walletView(supabase, user.id, 10)

  return (
    <WalletDashboard
      balanceCents={wallet.balanceCents}
      pendingCents={wallet.pendingCents}
      escrowCents={wallet.escrowCents}
      transactions={wallet.transactions}
      userId={user.id}
      tenantId={business?.platformTenantId ?? ""}
    />
  )
}
