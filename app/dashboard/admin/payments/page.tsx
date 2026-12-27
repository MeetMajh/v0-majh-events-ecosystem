import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { PaymentProvidersAdmin, type Overview } from "@/components/admin/payment-providers"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Payments | MAJH" }

/* /dashboard/admin/payments: which provider handles which kind of payment (payment_providers_overview, migration 229). */
export default async function PaymentsAdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/payments")
  const { data } = await supabase.rpc("payment_providers_overview")
  const o = data as Overview | null
  if (!o?.ok) return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Platform admins only" reason="Payment providers are managed by MAJH platform admins." backHref="/dashboard" /></div>
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Payments</h1>
        <p className="text-sm text-muted-foreground">Which provider handles each kind of payment right now. Providers and routes are database rows; a provider runs only while it is live and its switch is on.</p>
      </div>
      <PaymentProvidersAdmin overview={o} />
    </div>
  )
}
