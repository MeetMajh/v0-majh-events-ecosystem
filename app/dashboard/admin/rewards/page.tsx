import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { activeBusiness } from "@/lib/business"
import { NoBusiness } from "@/components/business/no-business"
import { BusinessSwitcher } from "@/components/business/business-switcher"
import RewardsFinanceClient, { type Finance } from "./rewards-finance-client"
import TaxConfigClient, { type TaxConfig } from "./tax-config-client"

export const dynamic = "force-dynamic"
export const metadata = { title: "Rewards & Points - MAJH OS" }

/*
  The issuer's books for REWARDS-001 (majh-foundry 00-governance/REWARDS-001-POLICY.md).

  Read with the signed-in person's own session: RLS shows exactly what they
  may see, and `rewards_finance()` refuses the balance check to anyone
  without read_finance. Every change on this screen is an intent proposed to
  /api/intents; the second person approves it in the Inbox. Nothing here
  writes a table, and the database would refuse it if it tried.
*/
export default async function RewardsFinancePage() {
  const { userId } = await requireStaff("staff")
  const supabase = await createClient()
  const core = supabase.schema("core")
  // The issuer is the business the person is acting for (switcher), not a fixed tenant.
  const business = await activeBusiness(supabase)
  if (!business) return <NoBusiness what="rewards finance" />
  const ISSUER = business.tenantId

  const [{ data: tenants }, finance, { data: tournaments }, { data: sponsors }, { data: agreements }, { data: vouchers }, { data: taxConfig }] =
    await Promise.all([
      supabase.rpc("my_tenants"),
      supabase.rpc("rewards_finance", { p_tenant: ISSUER }),
      supabase.from("tournaments").select("id, name, start_date, status").order("start_date", { ascending: false }).limit(50),
      supabase.from("sponsors").select("id, name").order("name"),
      core.from("venue_agreements").select("venue_tenant_id, acceptance_rate, fee_cents, counsel_signoff_on, ended_on").eq("issuer_tenant_id", ISSUER),
      core
        .from("reward_vouchers")
        .select("id, code, status, points, price_cents, expires_at, user_id, venue_tenant_id, created_at")
        .eq("issuer_tenant_id", ISSUER)
        .eq("status", "issued")
        .order("expires_at")
        .limit(100),
      supabase.rpc("tax_configuration"),
    ])

  const me = ((tenants ?? []) as { tenant_id: string; name: string; capabilities: string[] | null }[]).find(
    (t) => t.tenant_id === ISSUER,
  )
  const caps = new Set(me?.capabilities ?? [])
  if (!caps.has("read_finance")) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-foreground">Rewards & Points</h1>
        <p className="text-sm text-muted-foreground">
          This screen is the rewards program&apos;s books. It needs finance access in MAJH Events, which you do not hold.
        </p>
      </div>
    )
  }

  const tenantNames = Object.fromEntries(((tenants ?? []) as { tenant_id: string; name: string }[]).map((t) => [t.tenant_id, t.name]))

  // Names for the prize register and live vouchers: who they belong to, for the people allowed to see the register.
  const fin = (finance.data ?? null) as Finance | null
  const userIds = Array.from(
    new Set([...(fin?.prizes ?? []).map((p) => p.user_id), ...((vouchers ?? []) as { user_id: string }[]).map((v) => v.user_id)]),
  )
  const { data: people } = userIds.length
    ? await supabase.from("profiles").select("id, username, display_name").in("id", userIds)
    : { data: [] as { id: string; username: string | null; display_name: string | null }[] }
  const names = Object.fromEntries((people ?? []).map((p) => [p.id, p.display_name || p.username || p.id.slice(0, 8)]))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Rewards & Points · {business.name}</h1>
          <BusinessSwitcher />
          <p className="text-sm text-muted-foreground">
            MAJH Points as the issuer&apos;s books: what is owed to players, sponsors and venues, and whether it reconciles.
            Governed by REWARDS-001. Changes are requests; a second person approves them in the{" "}
            <Link href="/dashboard/admin/inbox" className="text-primary hover:underline">Inbox</Link>.
          </p>
        </div>
      </div>
      {finance.error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          The books could not be read: {finance.error.message}
        </p>
      ) : (
        <RewardsFinanceClient
          userId={userId}
          issuerTenantId={ISSUER}
          canWrite={caps.has("write_finance")}
          finance={fin!}
          tournaments={(tournaments ?? []) as { id: string; name: string; start_date: string | null; status: string | null }[]}
          sponsors={(sponsors ?? []) as { id: string; name: string }[]}
          venues={((agreements ?? []) as { venue_tenant_id: string; acceptance_rate: number; fee_cents: number; counsel_signoff_on: string | null; ended_on: string | null }[]).map((a) => ({
            ...a,
            name: tenantNames[a.venue_tenant_id] ?? a.venue_tenant_id.slice(0, 8),
          }))}
          vouchers={((vouchers ?? []) as { id: string; code: string; points: number; price_cents: number; expires_at: string; user_id: string; venue_tenant_id: string }[]).map((v) => ({
            ...v,
            player: names[v.user_id] ?? v.user_id.slice(0, 8),
            venue: tenantNames[v.venue_tenant_id] ?? "Venue",
          }))}
          playerNames={names}
          tenantNames={tenantNames}
        />
      )}
      {taxConfig && (
        <TaxConfigClient issuerTenantId={ISSUER} canWrite={caps.has("write_finance")} config={taxConfig as TaxConfig} />
      )}
    </div>
  )
}
