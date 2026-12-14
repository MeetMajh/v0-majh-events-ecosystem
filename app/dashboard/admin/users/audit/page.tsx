import Link from "next/link"
import { format } from "date-fns"
import { ArrowLeft, History } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { requireStaff } from "@/lib/auth/require-staff"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata = { title: "Role audit log - MAJH EVENTS" }

/*
  Every role change on the platform (public.role_change_logs): who changed whose role, from what to
  what, and why. Rows are written by the role functions; the table's policy lets admins read all of
  it. Linked from "Role Audit Log" on /dashboard/admin/users.
*/
export default async function RoleAuditPage() {
  await requireStaff("manager")
  const supabase = await createClient()

  const { data: logs, error } = await supabase
    .from("role_change_logs")
    .select("id, target_user_id, changed_by_user_id, previous_role, new_role, change_type, reason, created_at")
    .order("created_at", { ascending: false })
    .limit(200)

  const ids = [...new Set((logs || []).flatMap((l) => [l.target_user_id, l.changed_by_user_id]).filter(Boolean))] as string[]
  const { data: people } = ids.length
    ? await supabase.from("profiles").select("id, first_name, last_name, display_name, username").in("id", ids)
    : { data: [] as { id: string; first_name: string | null; last_name: string | null; display_name: string | null; username: string | null }[] }
  const name = (id: string | null) => {
    if (!id) return "System"
    const p = (people || []).find((x) => x.id === id)
    return p?.display_name || [p?.first_name, p?.last_name].filter(Boolean).join(" ") || p?.username || "Unknown user"
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/dashboard/admin/users"><ArrowLeft className="mr-2 h-4 w-4" />Users</Link>
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><History className="h-5 w-5" /> Role audit log</CardTitle>
          <CardDescription>The last 200 role changes, newest first.</CardDescription>
        </CardHeader>
        <CardContent>
          {error ? (
            <p className="text-sm text-muted-foreground">
              You can't read the role log with this account. Only platform admins can see who changed which role.
            </p>
          ) : !logs || logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No role changes recorded yet.</p>
          ) : (
            <div className="divide-y">
              {logs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm">
                  <span className="w-40 shrink-0 text-muted-foreground">{format(new Date(l.created_at), "MMM d, yyyy HH:mm")}</span>
                  <Link href={`/dashboard/admin/users/${l.target_user_id}/roles`} className="font-medium hover:underline">
                    {name(l.target_user_id)}
                  </Link>
                  <span className="flex items-center gap-1">
                    <Badge variant="outline">{l.previous_role || "none"}</Badge>→<Badge>{l.new_role || "none"}</Badge>
                  </span>
                  <span className="text-muted-foreground">by {name(l.changed_by_user_id)}</span>
                  {l.change_type && <Badge variant="secondary">{l.change_type}</Badge>}
                  {l.reason && <span className="w-full pl-0 text-muted-foreground md:pl-[10.75rem]">“{l.reason}”</span>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
