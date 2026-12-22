import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { RetentionRulesEditor, type Rule } from "@/components/media/retention-rules-editor"

export const dynamic = "force-dynamic"
export const metadata = { title: "Video retention rules" }

/*
  /dashboard/admin/media-retention: platform admins revisit the retention rules at any time (migration 190, founder
  2026-12-21). Rows, not code: change a number, give a reason, save; the change log below keeps every before and after.
*/
type Log = { changed_at: string; reason: string; changed_by: string; before: Partial<Rule> | null; after: Partial<Rule> }

export default async function MediaRetentionPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/media-retention")
  const { data } = await supabase.rpc("retention_rules")
  const res = data as { ok: boolean; rules: Rule[]; log: Log[] } | null
  if (!res?.ok) {
    return <div className="p-6"><AccessNotice title="Video retention rules" reason="Only platform admins set how long video is kept." backHref="/dashboard/media/storage" /></div>
  }
  const hours = (m: number | undefined) => (m == null ? "?" : `${Math.round((m / 60) * 10) / 10} h`)
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Video retention rules</h1>
          <p className="text-sm text-muted-foreground">
            How much video each plan keeps on Mux, how long before it moves to the archive, and the deletion notices. Change any number
            and give a reason; plans&apos; public feature lines update by themselves. Nothing moves until the archive is switched on.
          </p>
        </div>
        <Button asChild variant="outline"><Link href="/dashboard/media/storage?business=all">Video storage</Link></Button>
      </div>
      <RetentionRulesEditor rules={res.rules} />
      <Card>
        <CardHeader><CardTitle className="text-base">Change log</CardTitle><CardDescription>Every change, newest first.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {res.log.length === 0 && <p className="text-muted-foreground">No changes yet: the rules are as set on 21 December 2026.</p>}
          {res.log.map((l, i) => (
            <div key={i} className="border-t pt-2">
              <p><span className="font-medium">{l.changed_by}</span> · {new Date(l.changed_at).toLocaleString()} · {l.after.plan_slug ?? "business terms"}</p>
              <p className="text-muted-foreground">
                {l.before ? `Hours kept ${hours(l.before.hot_minutes)} → ${hours(l.after.hot_minutes)}, days hot ${l.before.hot_days} → ${l.after.hot_days}, days archived ${l.before.archive_days} → ${l.after.archive_days}` : "Business terms added"}. Why: {l.reason}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
