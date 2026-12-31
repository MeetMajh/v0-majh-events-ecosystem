import Link from "next/link"
import { redirect } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { MyPlacementOrders } from "@/components/overlay/placement-orders"
import { MyPlacementsReport, MyQualification, MyRevenueShare, NewSponsorForm, type Sponsor } from "@/components/overlay/sponsor-desk"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sponsors | MAJH" }

type Row = Sponsor & { assets: number; live_placements: number }

/* /dashboard/sponsors: sponsor accounts this person is on (my_sponsors), a new one, and how sponsors did on their own streams. */
export default async function SponsorsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/sponsors")
  const { data } = await supabase.rpc("my_sponsors")
  const rows = (data as Row[] | null) ?? []
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Sponsors</h1>
        <p className="text-sm text-muted-foreground">
          Companies put their logos and offers on MAJH stream overlays and see exactly how long they were on air and who clicked.
          Streamers and organisers place them from their <Link href="/dashboard/boards" className="underline">lower thirds</Link> and production desks.
          Prices and how paid sponsorship works: <Link href="/sponsorship" className="underline">Sponsor on MAJH</Link>.
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Your sponsor accounts</h2>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">You aren&apos;t on any sponsor account.</p>}
        {rows.map((s) => (
          <Link key={s.id} href={`/dashboard/sponsors/${s.id}`} className="flex items-center gap-3 rounded-lg border p-3 hover:bg-muted/40">
            {s.logo_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={s.logo_url} alt="" className="h-9 w-16 rounded bg-muted object-contain p-1" />}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{s.name}</p>
              <p className="text-xs text-muted-foreground">{s.assets} assets · {s.live_placements} live on streams now</p>
            </div>
            {s.sponsor_class === "house" && <Badge variant="secondary">House sponsor</Badge>}
            <Badge variant="outline" className="capitalize">{s.role}</Badge>
            {s.status === "suspended" && <Badge variant="destructive">Suspended</Badge>}
          </Link>
        ))}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Start a sponsor account</CardTitle>
            <CardDescription>For a company that wants to appear on streams. You become its owner and can add your team.</CardDescription></CardHeader>
          <CardContent><NewSponsorForm /></CardContent>
        </Card>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Sponsors on your streams</h2>
        <p className="text-sm text-muted-foreground">Every sponsor asset you placed on your boards or tournaments, with the same numbers the sponsor sees.
          When a sponsor pays MAJH for placements on your streams, you get this share of what MAJH actually receives: half of what MAJH sells, and 85% of sponsors you bring yourself. It is locked into each placement when you make it.</p>
        <MyRevenueShare />
        <MyQualification />
        <MyPlacementOrders />
        <MyPlacementsReport />
      </section>
    </div>
  )
}
