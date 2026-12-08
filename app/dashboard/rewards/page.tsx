import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { homeBusinessTenantId } from "@/lib/business"
import RewardsClient, { type CatalogReward, type MyRewards, type WaitingClaim } from "./rewards-client"

export const dynamic = "force-dynamic"
export const metadata = { title: "MAJH Points & Rewards" }

/*
  The player's side of REWARDS-001 (majh-foundry 00-governance/REWARDS-001-POLICY.md).

  Everything shown comes from the points ledger, read with the player's own
  session: `my_rewards()` (balance, what can be spent now, what is pending,
  vouchers, history) and `reward_catalog_for()` (the fixed reward list).
  Claiming a reward is an intent the player proposes for themselves; a MAJH
  owner or manager approves it, and only then is a voucher issued.
*/
export default async function RewardsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login")

  // The site's own business issues the points shown here (NEXT_PUBLIC_HOME_BUSINESS_SLUG).
  const ISSUER = await homeBusinessTenantId()
  const [{ data: mine }, { data: catalog }, { data: claims }] = await Promise.all([
    supabase.rpc("my_rewards"),
    supabase.rpc("reward_catalog_for", { p_issuer: ISSUER }),
    supabase.rpc("recent_intents", { p_tenant: ISSUER, p_status: "proposed", p_limit: 20 }),
  ])

  // The player's own claims still waiting for approval (RLS: a player reads only intents they proposed).
  const waiting: WaitingClaim[] = ((claims ?? []) as {
    id: string
    intent_type: string
    actor_id: string
    payload: { catalog_id?: unknown }
    created_at: string
  }[])
    .filter((i) => i.intent_type === "reward.claim" && i.actor_id === user.id && typeof i.payload?.catalog_id === "string")
    .map((i) => ({ id: i.id, catalog_id: i.payload.catalog_id as string, created_at: i.created_at }))

  return (
    <RewardsClient
      userId={user.id}
      issuerTenantId={ISSUER}
      mine={(mine as MyRewards | null) ?? { balance: 0, redeemable: 0, pending: 0, vouchers: [], history: [], policy: null }}
      catalog={(catalog ?? []) as CatalogReward[]}
      waiting={waiting}
    />
  )
}
