import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { myBusinesses } from "@/lib/business"
import { AccessNotice } from "@/components/access-notice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FillLengthsButton } from "@/components/media/fill-lengths-button"
import { RetentionSection, type RetentionStatus } from "@/components/media/retention-section"

export const dynamic = "force-dynamic"
export const metadata = { title: "Video storage" }

/*
  /dashboard/media/storage: what a business keeps on Mux and what it costs a month (retention plan phase 2, migration
  189). Owners and admins of a business see theirs; platform admins see every business and can switch between them
  (?business=<core tenant id>, "all" = every business). The numbers come from public.media_storage_report(): stored
  minutes x Mux's list rate, less Mux's own discounts for videos nobody played in 30 / 90 days. An estimate: Mux's
  invoice is the truth.
*/

type Heat = "recent" | "infrequent" | "cold"
type Report = {
  ok: boolean
  reason?: string
  rates: { usd_per_min: number; infrequent_discount: number; cold_discount: number }
  totals: { videos: number; minutes: number; usd_month: number; unknown_length: number }
  linked: number
  by_heat: { heat: Heat; videos: number; minutes: number; usd_month: number }[]
  by_type: { media_type: string; videos: number; minutes: number; usd_month: number }[]
  businesses: { id: string | null; name: string | null; videos: number; minutes: number; usd_month: number }[] | null
  largest: { id: string; title: string; media_type: string; minutes: number; usd_month: number; heat: Heat; last_played_at: string | null; owner: string }[]
}

const HEAT: Record<Heat, string> = { recent: "Played in the last 30 days", infrequent: "Not played for 30+ days (40% off)", cold: "Not played for 90+ days (60% off)" }
const usd = (n: number) => `$${Number(n).toFixed(2)}`
const hours = (m: number) => (m >= 60 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m)} min`)

export default async function VideoStoragePage(props: { searchParams: Promise<{ business?: string; mine?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/media/storage")

  const businesses = await myBusinesses(supabase)
  const { data: admin } = await supabase.rpc("is_platform_admin")
  const isPlatform = admin === true
  const managed = businesses.filter((b) => isPlatform || ["owner", "admin"].includes(b.role))
  const { business, mine } = await props.searchParams

  // your own videos (no business, or ?mine=1): the personal allowance, what happens next, pin buttons
  if (mine === "1" || (!isPlatform && managed.length === 0)) {
    const { data: own } = await supabase.rpc("media_retention_status", { p_business: null })
    const s = own as RetentionStatus | null
    return (
      <div className="mx-auto max-w-5xl space-y-6 p-3 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">My video storage</h1>
            <p className="text-sm text-muted-foreground">
              Your own recordings and uploads kept on Mux (not ones made for a business you belong to). Linked YouTube, Twitch and Kick
              videos don&apos;t count.
            </p>
          </div>
          <div className="flex gap-2">
            {(isPlatform || managed.length > 0) && <Button asChild variant="outline"><Link href="/dashboard/media/storage">Business storage</Link></Button>}
            <Button asChild variant="outline"><Link href="/dashboard/media/library">VODs and clips</Link></Button>
          </div>
        </div>
        {s?.ok ? <RetentionSection s={s} isPlatform={isPlatform} /> : (
          <AccessNotice title="My video storage" reason="Your storage summary isn't available right now. Try again in a minute." backHref="/dashboard/media/library" />
        )}
      </div>
    )
  }

  const pick = business === "all" && isPlatform ? null : managed.find((b) => b.tenantId === business)?.tenantId ?? (isPlatform ? null : managed[0].tenantId)
  const { data } = await supabase.rpc("media_storage_report", { p_business: pick })
  const r = data as Report | null
  const current = pick ? managed.find((b) => b.tenantId === pick)?.name ?? "This business" : "All businesses"
  const { data: ret } = pick ? await supabase.rpc("media_retention_status", { p_business: pick }) : { data: null }
  const retention = ret as RetentionStatus | null

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Video storage: {current}</h1>
          <p className="text-sm text-muted-foreground">
            What is kept on Mux and about what it costs each month. Mux charges per stored minute, less for videos nobody has played
            lately. Linked YouTube, Twitch and Kick videos cost nothing to store.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link href="/dashboard/media/storage?mine=1">My videos</Link></Button>
          <Button asChild variant="outline"><Link href="/dashboard/media/library">VODs and clips</Link></Button>
        </div>
      </div>

      {(isPlatform || managed.length > 1) && (
        <div className="flex flex-wrap gap-2">
          {isPlatform && (
            <Button asChild size="sm" variant={pick === null ? "default" : "outline"}><Link href="/dashboard/media/storage?business=all">All businesses</Link></Button>
          )}
          {managed.map((b) => (
            <Button key={b.tenantId} asChild size="sm" variant={pick === b.tenantId ? "default" : "outline"}>
              <Link href={`/dashboard/media/storage?business=${b.tenantId}`}>{b.name}</Link>
            </Button>
          ))}
        </div>
      )}

      {!r?.ok ? (
        <AccessNotice title="Video storage" reason="This business's storage report isn't available to you." backHref="/dashboard/media/library" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card><CardHeader className="pb-2"><CardDescription>Stored on Mux</CardDescription><CardTitle className="text-2xl">{hours(r.totals.minutes)}</CardTitle></CardHeader>
              <CardContent className="text-xs text-muted-foreground">{r.totals.videos} videos{r.linked > 0 && ` · ${r.linked} linked from elsewhere`}</CardContent></Card>
            <Card><CardHeader className="pb-2"><CardDescription>About this much a month</CardDescription><CardTitle className="text-2xl">{usd(r.totals.usd_month)}</CardTitle></CardHeader>
              <CardContent className="text-xs text-muted-foreground">at {usd(r.rates.usd_per_min * 60)} per stored hour (Mux list rate, 1080p)</CardContent></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Length still unknown</CardDescription><CardTitle className="text-2xl">{r.totals.unknown_length}</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-xs text-muted-foreground">
                <p>Videos Mux hasn&apos;t told us the length of yet; they count as 0 above. MAJH asks Mux for them every 10 minutes.</p>
                {isPlatform && r.totals.unknown_length > 0 && <FillLengthsButton />}
              </CardContent></Card>
          </div>

          {retention?.ok ? <RetentionSection s={retention} isPlatform={isPlatform} /> : !pick && (
            <p className="text-sm text-muted-foreground">Pick a business above to see its allowance and what happens next.</p>
          )}

          <Card>
            <CardHeader><CardTitle className="text-base">By when they were last played</CardTitle></CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Group</th><th>Videos</th><th>Stored</th><th>A month</th></tr></thead>
                <tbody>
                  {r.by_heat.map((h) => (
                    <tr key={h.heat} className="border-t"><td className="py-2">{HEAT[h.heat]}</td><td>{h.videos}</td><td>{hours(h.minutes)}</td><td>{usd(h.usd_month)}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">By kind of video</CardTitle></CardHeader>
            <CardContent>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Kind</th><th>Videos</th><th>Stored</th><th>A month</th></tr></thead>
                <tbody>
                  {r.by_type.map((t) => (
                    <tr key={t.media_type} className="border-t"><td className="py-2">{t.media_type.replace("_", " ")}</td><td>{t.videos}</td><td>{hours(t.minutes)}</td><td>{usd(t.usd_month)}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {r.businesses && (
            <Card>
              <CardHeader><CardTitle className="text-base">By business</CardTitle></CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Business</th><th>Videos</th><th>Stored</th><th>A month</th></tr></thead>
                  <tbody>
                    {r.businesses.map((b) => (
                      <tr key={b.id ?? "none"} className="border-t">
                        <td className="py-2">{b.id ? <Link className="underline" href={`/dashboard/media/storage?business=${b.id}`}>{b.name ?? "Business"}</Link> : "No business"}</td>
                        <td>{b.videos}</td><td>{hours(b.minutes)}</td><td>{usd(b.usd_month)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle className="text-base">Longest videos</CardTitle><CardDescription>Where most of the storage goes.</CardDescription></CardHeader>
            <CardContent className="space-y-2">
              {r.largest.length === 0 && <p className="text-sm text-muted-foreground">No videos stored on Mux yet.</p>}
              {r.largest.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/media/${v.id}`} className="font-medium underline">{v.title || "Untitled"}</Link>
                    <p className="text-xs text-muted-foreground">
                      {v.owner} · {v.media_type.replace("_", " ")} · {v.last_played_at ? `last played ${new Date(v.last_played_at).toLocaleDateString()}` : "not played since tracking began"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{hours(v.minutes)}</Badge>
                    <span className="text-xs">{usd(v.usd_month)} a month</span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">
            Estimates use Mux&apos;s list rates (${Number(r.rates.usd_per_min).toFixed(4)} per stored minute a month; {Math.round(r.rates.infrequent_discount * 100)}% off after 30
            days without a play, {Math.round(r.rates.cold_discount * 100)}% off after 90). Plays are counted from 17 December 2026.
          </p>
        </>
      )}
    </div>
  )
}
