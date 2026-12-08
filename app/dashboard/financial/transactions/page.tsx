import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { activeBusiness } from "@/lib/business"
import { walletView } from "@/lib/financial/wallet-view"
import { TransactionsTable } from "@/components/financial/transactions-table"

export const metadata = {
  title: "Transactions | Financial Dashboard | MAJH Events",
  description: "View your complete transaction history",
}

export default async function TransactionsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect("/auth/login")

  // The person's own money movements (lib/financial/wallet-view.ts).
  const business = await activeBusiness(supabase)
  const wallet = await walletView(supabase, user.id, 200)

  return (
    <TransactionsTable 
      transactions={wallet.transactions}
      userId={user.id}
      tenantId={business?.platformTenantId ?? ""}
    />
  )
}
