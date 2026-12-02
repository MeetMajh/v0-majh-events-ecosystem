import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { getContactSubmissions } from "@/lib/content-actions"
import InboxClient, { type InboxIntent, type InboxTenant, type IntentTypeInfo } from "./inbox-client"

export const dynamic = "force-dynamic"
export const metadata = { title: "Inbox - MAJH OS" }

/*
  The approval inbox — RALPH_BLUEPRINT §5.1: "a human reviews and approves
  before the change is applied." The intent queue (084) is the table; this is
  the reviewer UI that lands in the same work block as Ralph's loop.

  Everything here is read with the signed-in person's session, so the page
  shows exactly what RLS lets them see: intents in tenants where they hold
  read_service, enquiries where they hold manage_tenant (085). Whether they
  can DECIDE an intent is computed from their capabilities for display only;
  the database makes the real decision and refuses anything else.
*/
export default async function InboxPage() {
  const { userId } = await requireStaff("staff")
  const supabase = await createClient()

  const [{ data: tenants }, { data: catalogue }, { data: recent }] = await Promise.all([
    supabase.rpc("my_tenants"),
    supabase.rpc("intent_catalogue"),
    supabase.rpc("recent_intents", { p_tenant: null, p_status: null, p_limit: 50 }),
  ])

  const enquiries = await getContactSubmissions()

  const intents = ((recent ?? []) as InboxIntent[]).map((i) => ({
    ...i,
    tenant_name: (tenants ?? []).find((t: InboxTenant) => t.tenant_id === i.tenant_id)?.name ?? null,
  }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Inbox</h1>
        <p className="text-sm text-muted-foreground">
          Proposals waiting for a decision, what was decided, and incoming enquiries. Ralph proposes here; only a
          person approves.
        </p>
      </div>
      <InboxClient
        userId={userId}
        tenants={(tenants ?? []) as InboxTenant[]}
        intentTypes={(catalogue ?? []) as IntentTypeInfo[]}
        intents={intents}
        enquiries={enquiries}
      />
    </div>
  )
}
