import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { getSwitchboard } from "@/lib/switches"
import SwitchboardClient from "./switchboard-client"

export const dynamic = "force-dynamic"
export const metadata = { title: "Switchboard - MAJH OS" }

/*
  The switchboard (SUB-002; majh-foundry D-031, D-025, D-026).

  Every feature is built; this page says which ones the platform is running, what each metered
  provider has cost this month against its cap, and who approved each gated feature on what
  document. Read with the signed-in person's own session: public.switchboard() returns null to
  anyone who is not a platform admin. Every change is an intent proposed to /api/intents; gated
  approvals need a second person in the Inbox. Nothing here writes a table.
*/
export default async function SwitchboardPage() {
  await requireStaff("manager")
  const supabase = await createClient()
  const board = await getSwitchboard(supabase)

  if (!board) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-foreground">Switchboard</h1>
        <p className="text-sm text-muted-foreground">
          This page turns platform features on and off and sets monthly spending caps. It needs platform admin access,
          which you do not hold.
        </p>
      </div>
    )
  }

  return <SwitchboardClient board={board} />
}
