import Link from "next/link"
import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FloorPlan } from "@/components/stores/floor-plan"
import { EventNight, FrontDesk, Shifts, UnitsEditor } from "@/components/stores/store-ops"
import { Retail, StoreSettings, StoreWidget } from "@/components/stores/store-admin"
import { createClient } from "@/lib/supabase/server"
import { siteUrl } from "@/lib/site-url"
import type { Floor } from "@/lib/stores"

export const dynamic = "force-dynamic"
export const metadata = { title: "Run the store | MAJH" }

/*
  /dashboard/store/<id>?tab=: one store, run from one page (migrations 196-198). Tabs: Front desk, Event night, Floor plan,
  Tables and stations, Shifts, Retail, Settings, Website widget. The team sees what their role allows; the database decides
  (core.can_work_store / core.can_run_store), the tabs only follow it.
*/
const TABS = [
  { key: "desk", label: "Front desk", staff: true },
  { key: "event", label: "Event night", staff: true },
  { key: "floor", label: "Floor plan", staff: false },
  { key: "units", label: "Tables and stations", staff: false },
  { key: "shifts", label: "Shifts and team", staff: true },
  { key: "retail", label: "Retail", staff: true },
  { key: "settings", label: "Settings", staff: false },
  { key: "widget", label: "Website widget", staff: false },
]

export default async function StorePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; layout?: string }> }) {
  const { id } = await params
  const { tab = "desk", layout } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=/dashboard/store/${id}`)
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <AccessNotice title="Store not found" reason="This link is incomplete." backHref="/dashboard/store" backLabel="My stores" />
  const { data: isAdmin } = await supabase.rpc("is_platform_admin")
  const { data } = await supabase.rpc("store_floor", { p_store: id, p_at: null, p_layout: layout && /^[0-9a-f-]{36}$/i.test(layout) ? layout : null })
  const floor = data as Floor | { ok: false; reason: string } | null
  if (!floor || !floor.ok) return <AccessNotice title="Store not found" reason="No store has this id, or it was removed." backHref="/dashboard/store" backLabel="My stores" />
  if (!floor.staff) return <AccessNotice title={floor.store.name} reason="Only this store's team can open its back office. Ask an owner or manager to add you under Shifts and team." backHref={`/stores/${floor.store.slug}`} backLabel="See the store page" />
  const tabs = TABS.filter((t) => t.staff || floor.manager)
  const current = tabs.find((t) => t.key === tab)?.key ?? "desk"
  const settingDefaults = Object.entries(floor.store.settings).map(([key, value]) => ({ key, value: Number(value), description: SETTING_TEXT[key] ?? key.replace(/_/g, " ") }))

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{floor.store.name}</h1>
          <p className="text-sm text-muted-foreground">{floor.manager ? "Owner / manager" : "Team"} · {floor.store.timezone}</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link href={`/stores/${floor.store.slug}`}>Public store page</Link></Button>
          <Button asChild variant="outline"><Link href="/dashboard/my-store">My shifts</Link></Button>
        </div>
      </div>
      <nav className="flex flex-wrap gap-1 border-b pb-2">
        {tabs.map((t) => (
          <Button key={t.key} asChild size="sm" variant={t.key === current ? "default" : "ghost"}>
            <Link href={`/dashboard/store/${id}?tab=${t.key}`}>{t.label}</Link>
          </Button>
        ))}
      </nav>
      {current === "desk" && <FrontDesk floor={floor} />}
      {current === "event" && <EventNight floor={floor} />}
      {current === "floor" && (
        <Card>
          <CardHeader><CardTitle className="text-base">Floor plan · {floor.layout.name}</CardTitle>
            <CardDescription>Drag furniture and stations; drag the corner to resize. Keep several layouts (normal days, weekly TCG night, large tournament, console night) and switch between them; the tables themselves stay the same.</CardDescription></CardHeader>
          <CardContent><FloorPlan floor={floor} editable /></CardContent>
        </Card>
      )}
      {current === "units" && <UnitsEditor floor={floor} />}
      {current === "shifts" && <Shifts floor={floor} />}
      {current === "retail" && <Retail floor={floor} platformAdmin={isAdmin === true} />}
      {current === "settings" && <StoreSettings floor={floor} defaults={settingDefaults} />}
      {current === "widget" && <StoreWidget floor={floor} siteUrl={siteUrl()} />}
    </div>
  )
}

const SETTING_TEXT: Record<string, string> = {
  booking_slot_minutes: "Bookings start and end on this grid (minutes)",
  booking_max_minutes: "Longest booking a customer can make (minutes)",
  booking_max_days_ahead: "How far ahead customers can book (days)",
  booking_max_active: "Upcoming bookings one customer may hold",
  no_show_grace_minutes: "Mark a booking no-show this long after it starts (minutes)",
  hold_days: "Days a pickup hold is kept",
  hold_max_qty: "Most of one product a customer can hold",
  round_minutes: "How long a tournament round keeps a table (minutes)",
}
