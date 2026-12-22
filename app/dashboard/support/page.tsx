import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { CaseThread, type CaseRow } from "@/components/guardians/case-thread"

export const dynamic = "force-dynamic"
export const metadata = { title: "My support cases" }

/* /dashboard/support: the cases a member opened with a Guardian (migration 192), with the team's replies. */
export default async function MySupportPage(props: { searchParams: Promise<{ case?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/support")
  const { case: focus } = await props.searchParams
  const { data } = await supabase.rpc("my_guardian_cases")
  const cases = (data ?? []) as CaseRow[]
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">My support cases</h1>
          <p className="text-sm text-muted-foreground">Questions you sent to the MAJH team through the Guardians. Replies also arrive in your notifications.</p>
        </div>
        <Button asChild variant="outline"><Link href="/help">Help and FAQ</Link></Button>
      </div>
      {cases.length === 0 && (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No cases yet. To open one, tap the Lion at the bottom of any page and choose &quot;Talk to a person&quot;.
        </p>
      )}
      {cases.map((c) => <CaseThread key={c.id} c={c} staff={false} highlight={c.id === focus} />)}
    </div>
  )
}
