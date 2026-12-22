import Link from "next/link"
import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { PassRules, StaffRoster, WaiverEditor, ZonesEditor, type PassRow, type Zone } from "@/components/ticketing/access-setup"

export const dynamic = "force-dynamic"
export const metadata = { title: "Passes and staff | MAJH Ticketing" }

/* /dashboard/ticketing/<event>/access: the event's zones, pass rules, waiver and staff (migration 193). Event managers only. */
export default async function AccessSetupPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=/dashboard/ticketing/${eventId}/access`)
  const { data: staffRes } = await supabase.rpc("event_staff_list", { p_event: eventId })
  const s = staffRes as { ok: boolean; staff: Array<{ user_id: string; role: string; name: string; username: string | null }> } | null
  if (!s?.ok) return <div className="p-6"><AccessNotice title="Passes and staff" reason="Only the people who run this event (its creator, the business's owners and admins, and event managers) can change these settings." backHref="/dashboard/ticketing" backLabel="Back to ticketing" /></div>
  const admin = createAdminClient()
  const [{ data: event }, { data: passes }, { data: waivers }, { data: stats }] = await Promise.all([
    admin.from("events").select("id, name, zones").eq("id", eventId).maybeSingle(),
    admin.from("ticket_types").select("id, name, pass_kind, credential_role, zones, valid_dates, reentry, min_age, waiver_required").eq("event_id", eventId).order("sort_order"),
    admin.from("event_waivers").select("version, title, body, minors_need_guardian").eq("event_id", eventId).order("version", { ascending: false }).limit(1),
    supabase.rpc("event_stats", { p_event: eventId }),
  ])
  if (!event) return <div className="p-6"><AccessNotice title="Event not found" reason="This event was deleted." backHref="/dashboard/ticketing" /></div>
  const zones = ((event.zones as Zone[] | null) ?? [{ key: "general", label: "General admission" }])
  const st = stats as { refused?: Record<string, number>; inside_now?: number; checked_in?: number } | null
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Passes and staff: {event.name}</h1>
          <p className="text-sm text-muted-foreground">What each pass opens, on which days, and who works the gates. The gate reads these rules for every scan.</p></div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link href={`/dashboard/ticketing/${eventId}`}>Event</Link></Button>
          <Button asChild><Link href={`/dashboard/ticketing/${eventId}/check-in`}>Open the gate</Link></Button>
        </div>
      </div>
      <ZonesEditor eventId={eventId} zones={zones} />
      <Card>
        <CardHeader><CardTitle className="text-base">Pass rules</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {(passes ?? []).length === 0 && <p className="text-sm text-muted-foreground">No ticket types yet. Add them on the event page first.</p>}
          {(passes as PassRow[] ?? []).map((p) => <PassRules key={p.id} pass={p} zones={zones} />)}
        </CardContent>
      </Card>
      <WaiverEditor eventId={eventId} current={waivers?.[0] ?? null} />
      <StaffRoster eventId={eventId} staff={s.staff} />
      {st && (
        <Card>
          <CardHeader><CardTitle className="text-base">At the gate so far</CardTitle></CardHeader>
          <CardContent className="text-sm">
            <p>{st.checked_in ?? 0} checked in · {st.inside_now ?? 0} inside now</p>
            <p className="text-muted-foreground">Turned away: {Object.entries(st.refused ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(" · ") || "none"}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
