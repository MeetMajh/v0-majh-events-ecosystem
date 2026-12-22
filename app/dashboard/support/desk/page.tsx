import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { CaseThread, type CaseRow } from "@/components/guardians/case-thread"

export const dynamic = "force-dynamic"
export const metadata = { title: "Support desk" }

/*
  /dashboard/support/desk: cases routed to the people on a business's ladder (migration 192): staff, then the tournament's
  moderators and coordinator, then the business's managers, then the platform owner. An unclaimed case climbs a level when
  its time runs out (core.guardian_escalation_tiers, every 5 minutes). Tournament judge calls stay on /dashboard/staff.
*/
export default async function SupportDeskPage(props: { searchParams: Promise<{ case?: string; show?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/support/desk")
  const { case: focus, show } = await props.searchParams
  const { data } = await supabase.rpc("guardian_case_desk", { p_status: show === "resolved" ? "resolved" : "active" })
  const r = data as { ok: boolean; cases: CaseRow[] } | null
  const cases = r?.cases ?? []
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Support desk</h1>
          <p className="text-sm text-muted-foreground">
            Cases members opened with the Guardians. Take one, reply, and mark it resolved. Unclaimed cases move up a level when their time runs out.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant={show === "resolved" ? "outline" : "default"}><Link href="/dashboard/support/desk">Active</Link></Button>
          <Button asChild size="sm" variant={show === "resolved" ? "default" : "outline"}><Link href="/dashboard/support/desk?show=resolved">Resolved</Link></Button>
          <Button asChild size="sm" variant="outline"><Link href="/dashboard/staff">Tournament tickets</Link></Button>
        </div>
      </div>
      {!r?.ok && <AccessNotice title="Support desk" reason="Sign in to see the cases routed to you." backHref="/dashboard" />}
      {r?.ok && cases.length === 0 && (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          {show === "resolved" ? "No resolved cases you can see." : "Nothing waiting. Cases appear here when a member's question reaches your level."}
        </p>
      )}
      {cases.map((c) => <CaseThread key={c.id} c={c} staff highlight={c.id === focus} />)}
    </div>
  )
}
