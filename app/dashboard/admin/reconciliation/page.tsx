import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { FinancialReconciliationDashboard } from "@/components/financials/financial-reconciliation-dashboard"

export const metadata = {
  title: "Financial Reconciliation | Admin",
  description: "Reconcile Stripe payments, database records, and wallet balances",
}

export default async function ReconciliationPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login?next=%2Fdashboard%2Fadmin%2Freconciliation")
  }

  // Check admin access
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .single()

  if (!profile?.is_admin) {
    // Say why, instead of bouncing to the dashboard without a word.
    return (
      <div className="flex min-h-[320px] items-center justify-center p-6 text-center text-sm text-muted-foreground">
        <div className="max-w-md space-y-2">
          <p className="text-base font-medium text-foreground">Platform admins only</p>
          <p>Financial reconciliation compares Stripe, the database and every wallet on the platform, so it is open to platform owners and admins.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Financial Reconciliation</h1>
        <p className="text-muted-foreground">
          Verify that Stripe payments, database records, and wallet balances are in sync
        </p>
      </div>
      
      <FinancialReconciliationDashboard />
    </div>
  )
}
