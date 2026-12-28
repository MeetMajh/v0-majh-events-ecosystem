import Link from "next/link"
import { AccessNotice } from "@/components/access-notice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { BookingForm, LiveFloor, Shelf } from "@/components/stores/storefront"
import { createClient } from "@/lib/supabase/server"
import { DoItForMe } from "@/components/workflows/do-it-for-me"
import { DAYS, inZone, money, type Floor } from "@/lib/stores"

export const dynamic = "force-dynamic"

/*
  /stores/<slug> (public, migrations 196-198): the store as a place. Front desk (hours, address), the live floor (every
  table and station with its state), tonight's and upcoming events (tournaments linked to the store), booking, and the shelf.
*/
type Ev = { id: string; name: string; slug: string; status: string; start: string | null; format: string | null; entry_fee_cents: number | null; max: number | null; official_label: string; game: string | null; players: number }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const supabase = await createClient()
  const { data } = await supabase.from("stores").select("name, tagline").eq("slug", slug).maybeSingle()
  return { title: data ? `${data.name} | Game store` : "Store", description: data?.tagline ?? "A game store on MAJH" }
}

export default async function StorePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ unpaid?: string }> }) {
  const { slug } = await params
  const { unpaid } = await searchParams
  const supabase = await createClient()
  const [{ data: floorData }, { data: evData }, { data: { user } }] = await Promise.all([
    supabase.rpc("store_floor", { p_store: slug, p_at: null, p_layout: null }),
    supabase.rpc("store_events", { p_store: slug }),
    supabase.auth.getUser(),
  ])
  const floor = floorData as Floor | { ok: false; reason: string } | null
  if (!floor || !floor.ok) {
    return <AccessNotice title="Store not found" reason={floor && "reason" in floor && floor.reason === "not_public" ? "This store isn't open to the public yet." : "No store has this address. It may have been renamed."} backHref="/stores" backLabel="All stores" />
  }
  const s = floor.store
  const events = (evData as Ev[] | null) ?? []
  const families = floor.units.reduce<Record<string, number>>((a, u) => { if (u.active) a[u.kind_label] = (a[u.kind_label] ?? 0) + 1; return a }, {})
  const freeNow = floor.units.filter((u) => u.active && u.live.state === "available").length
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-start gap-4">
        {s.logo_url && /^https:\/\//.test(s.logo_url) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.logo_url} alt="" className="h-20 w-20 rounded-lg object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold">{s.name}</h1>
          {s.tagline && <p className="text-muted-foreground">{s.tagline}</p>}
          <p className="text-sm text-muted-foreground">{[s.address, s.city, s.region].filter(Boolean).join(", ")}{s.phone ? ` · ${s.phone}` : ""}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(families).map(([k, n]) => <Badge key={k} variant="secondary">{n} × {k}</Badge>)}
            <Badge variant="outline">{freeNow} free now</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href="#book">Book a table or station</a></Button>
          {s.website && <Button asChild variant="outline"><a href={s.website} target="_blank" rel="noreferrer">Store website</a></Button>}
          {floor.staff && <Button asChild variant="outline"><Link href={`/dashboard/store/${s.id}`}>Manage</Link></Button>}
        </div>
      </div>

      {unpaid && /^SO-\d{4}-\d+$/.test(unpaid) && (
        <p className="rounded border border-amber-500 bg-amber-500/10 p-3 text-sm">Order {unpaid} wasn't paid, so nothing was charged. Its items are held for about 30 minutes; pay again from the shelf or cancel it in <Link className="underline" href="/dashboard/my-store">My store visits</Link>.</p>
      )}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader><CardTitle className="text-base">The floor right now</CardTitle></CardHeader>
          <CardContent><LiveFloor floor={floor} signedIn={!!user} /></CardContent>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-base">Events</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {events.length === 0 && <p className="text-muted-foreground">No events posted right now.</p>}
              {events.map((e) => (
                <div key={e.id} className="rounded border p-2">
                  <p className="font-medium"><Link className="hover:underline" href={`/esports/tournaments/${e.slug}`}>{e.name}</Link></p>
                  <p className="text-muted-foreground">{e.start ? inZone(e.start, s.timezone) : "Date to be announced"}{e.game ? ` · ${e.game}` : ""}{e.format ? ` · ${e.format}` : ""}</p>
                  <p className="text-muted-foreground">{e.players}{e.max ? `/${e.max}` : ""} players · {e.entry_fee_cents ? money(e.entry_fee_cents) : "Free entry"} · {e.official_label}</p>
                  <div className="mt-1 flex gap-2">
                    <Link className="text-primary underline" href={`/esports/tournaments/${e.slug}`}>Details and sign-up</Link>
                    {e.status === "in_progress" && <Link className="underline" href={`/stores/${s.slug}/board/${e.id}`}>Pairings and tables</Link>}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Hours ({s.timezone.split("/").pop()?.replace("_", " ")} time)</CardTitle></CardHeader>
            <CardContent className="space-y-0.5 text-sm">
              {DAYS.map((d, i) => { const h = s.hours.find((x) => x.day === i); return <p key={d} className="flex justify-between"><span>{d}</span><span className="text-muted-foreground">{h ? `${h.open}–${h.close}` : "Closed"}</span></p> })}
            </CardContent>
          </Card>
          {s.about && <Card><CardContent className="whitespace-pre-wrap p-4 text-sm">{s.about}</CardContent></Card>}
        </div>
      </div>

      {user && (
        <DoItForMe
          workflow="store_book_table"
          subjectId={s.id}
          title="Book a table for me"
          buttonLabel="Book it for me"
          description="One press: I find the next free times that fit the store's hours and rules, book the first free table or station, and tell you where to sit. Or pick one yourself below."
        />
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">Book a table or station</CardTitle></CardHeader>
        <CardContent><BookingForm floor={floor} signedIn={!!user} /></CardContent>
      </Card>

      <Card id="shop" className="scroll-mt-24">
        <CardHeader><CardTitle className="text-base">On the shelf</CardTitle></CardHeader>
        <CardContent><Shelf slug={s.slug} signedIn={!!user} /></CardContent>
      </Card>
    </div>
  )
}
