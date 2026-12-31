import Link from "next/link"
import { BadgeCheck, BarChart3, Eye, MousePointerClick, Radio, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "Sponsor streams and events on MAJH",
  description: "Put your brand on competitive gaming streams and event nights. Pay only for verified views on MAJH; streamers share what you pay.",
}

/*
  /sponsorship (migration 249): the public page for companies. Every number comes from sponsorship_rate_card(), the same rows the orders,
  settlement and payouts use, so the page stays true when a price, share or rule changes. The network figures are the real last 30 days.
*/
type Card = {
  running: boolean
  minimums: { streamer_month: number; event_night: number; network_package: number }
  rate_cents_per_viewer_hour: number
  shares: { sponsor_placement: number | null; self_sourced_sponsor: number | null }
  threshold: { enforced: boolean; window_days: number; streams: number; stream_minutes: number; hours: number; avg_viewers: number; verified_view_seconds: number; brand_safe_replays: number }
  pay_days: number; hold_days: number; makegood_extensions: number; regulars_reserve_bps: number; conversion_window_days: number
  labels: { paid: string; sponsor: string }
  network: { streamers_30d: number; qualified_streamers: number; verified_viewer_hours_30d: number; impressions_30d: number; sponsors_paying: number }
}
const usd = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 })}`
const pct = (bps: number | null) => (bps === null ? "-" : `${bps / 100}%`)

export default async function SponsorshipPage() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("sponsorship_rate_card")
  const c = data as Card | null
  if (!c) return <div className="mx-auto max-w-3xl p-6 text-muted-foreground">The rate card isn&apos;t available right now. Try again in a minute.</div>
  const mins = Math.round(c.threshold.verified_view_seconds / 60)
  const products = [
    { name: "One streamer, 30 days", price: c.minimums.streamer_month, body: "Your logo or banner on one streamer's overlay for a month: on their OBS stream, and as a clickable card on their MAJH watch page." },
    { name: "One event night", price: c.minimums.event_night, body: "Your logo on a tournament's broadcast and on its public page, labelled as a sponsor, for the night of the event." },
    { name: "Network package, 30 days", price: c.minimums.network_package, body: "Several streamers for a month. You pay once; each streamer is paid by their share of the verified views your brand got." },
  ]
  const steps = [
    ["Order", "Start a sponsor account, upload your logo or banner (MAJH reviews it), pick what to buy and set the price at or above the minimum. MAJH suggests a price from each streamer's verified viewing."],
    ["Pay MAJH Events", `By card on MAJH's checkout, or by bank transfer. An order waits ${c.pay_days} days for payment.`],
    ["The streamer puts you up", "They're told the moment you pay and place your approved logo or banner on their overlay. It carries a label so viewers know it's a sponsor."],
    ["It runs and we count", "Every MAJH viewer who sees it on a watch page or event page is counted once per half hour, and every click is counted."],
    ["It settles on verified views", `When the order ends it settles on those views. If nothing drew a verified view, it runs again free${c.makegood_extensions > 1 ? ` up to ${c.makegood_extensions} times` : " once"}, then MAJH reviews it with you.`],
    ["Streamers are paid", `Each streamer's share waits ${c.hold_days} days (the refund window), then goes into their MAJH wallet. Shares are only ever paid from money you actually paid.`],
  ]
  return (
    <div className="mx-auto max-w-5xl space-y-14 px-4 py-14">
      <section className="space-y-4">
        <p className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary"><BadgeCheck className="h-3 w-3" />For brands and local businesses</p>
        <h1 className="text-4xl font-bold tracking-tight">Sponsor the streams and events your customers watch</h1>
        <p className="max-w-3xl text-lg text-muted-foreground">
          MAJH runs competitive gaming: tournaments, match rooms, streams. Put your brand on them and pay only for views MAJH can verify,
          with a report that shows every minute on air and every click. The streamers you sponsor share what you pay.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg"><Link href="/dashboard/sponsors">Start sponsoring</Link></Button>
          <Button asChild size="lg" variant="outline"><a href="#views">What counts as a view</a></Button>
        </div>
        {!c.running && <p className="text-sm text-amber-600">New orders are paused right now. You can still set up your account and assets.</p>}
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">What you can buy</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {products.map((p) => (
            <div key={p.name} className="space-y-2 rounded-xl border p-5">
              <p className="font-semibold">{p.name}</p>
              <p className="text-3xl font-bold">from {usd(p.price)}</p>
              <p className="text-sm text-muted-foreground">{p.body}</p>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Suggested prices work out at about {usd(c.rate_cents_per_viewer_hour)} per verified viewer-hour of the streamer&apos;s last 30 days, never below the minimum.
          A network package keeps {pct(c.regulars_reserve_bps)} of the streamers&apos; money for those who stream regularly.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">How it works</h2>
        <ol className="grid gap-3 md:grid-cols-2">
          {steps.map(([t, b], i) => (
            <li key={t} className="flex gap-3 rounded-xl border p-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span>
              <div><p className="font-medium">{t}</p><p className="text-sm text-muted-foreground">{b}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section id="views" className="scroll-mt-24 space-y-4">
        <h2 className="text-2xl font-semibold">What counts, and what doesn&apos;t</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2 rounded-xl border p-5"><Eye className="h-5 w-5 text-primary" /><p className="font-medium">Verified views</p>
            <p className="text-sm text-muted-foreground">A view is one MAJH viewer seeing your sponsor on a watch page or event page, counted once per half hour. For a streamer&apos;s audience, a viewer counts after watching {mins} minutes. The streamer&apos;s own viewing never counts.</p></div>
          <div className="space-y-2 rounded-xl border p-5"><MousePointerClick className="h-5 w-5 text-primary" /><p className="font-medium">Clicks and sales</p>
            <p className="text-sm text-muted-foreground">Clicks on MAJH pages and visits through the short link on the stream are counted apart. Your server can report sales back with a conversion key for up to {c.conversion_window_days} days, so you see what each placement sold.</p></div>
          <div className="space-y-2 rounded-xl border p-5"><ShieldCheck className="h-5 w-5 text-primary" /><p className="font-medium">Never added</p>
            <p className="text-sm text-muted-foreground">Viewers on YouTube, Twitch or other sites are counted by those sites, not by MAJH, and are never added to your numbers. You pay on MAJH&apos;s verified views alone.</p></div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Where your brand appears</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2 rounded-xl border p-5"><Radio className="h-5 w-5 text-primary" /><p className="font-medium">On the stream</p>
            <p className="text-sm text-muted-foreground">On the streamer&apos;s overlay: a seat logo, &quot;presented by&quot;, a corner logo, or a banner with a short link viewers can type.</p></div>
          <div className="space-y-2 rounded-xl border p-5"><MousePointerClick className="h-5 w-5 text-primary" /><p className="font-medium">On MAJH, clickable</p>
            <p className="text-sm text-muted-foreground">As a card beside the video on the streamer&apos;s MAJH watch page and on the event&apos;s page, and in timed sponsor drops the streamer can launch mid-stream.</p></div>
          <div className="space-y-2 rounded-xl border p-5"><BadgeCheck className="h-5 w-5 text-primary" /><p className="font-medium">Always labelled</p>
            <p className="text-sm text-muted-foreground">Paid placements say &quot;{c.labels.paid}&quot;; other sponsors say &quot;{c.labels.sponsor}&quot;. Viewers always know.</p></div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Streamers share what you pay</h2>
        <p className="text-muted-foreground">
          A streamer gets {pct(c.shares.sponsor_placement)} of a sponsorship MAJH sells on their stream, and {pct(c.shares.self_sourced_sponsor)} when they brought you to MAJH themselves.
          To carry MAJH-sold sponsors a streamer meets a monthly bar on MAJH: {c.threshold.streams} streams of {c.threshold.stream_minutes}+ minutes, {c.threshold.hours} hours,
          {" "}{c.threshold.avg_viewers} viewers watching at once on average, and {c.threshold.brand_safe_replays} brand-safe replay{c.threshold.brand_safe_replays === 1 ? "" : "s"} in the last {c.threshold.window_days} days.
          {c.threshold.enforced ? "" : " During the pilot every streamer may carry sponsors while they build toward it."}
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-2xl font-semibold"><BarChart3 className="h-5 w-5" />The network, last 30 days</h2>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
          {[["Streamers live on MAJH", c.network.streamers_30d], ["Meeting the monthly bar", c.network.qualified_streamers],
            ["Verified viewer-hours", c.network.verified_viewer_hours_30d], ["Sponsor views counted", c.network.impressions_30d]].map(([l, v]) => (
            <div key={String(l)} className="rounded-xl border p-4"><p className="text-xs text-muted-foreground">{l}</p><p className="text-2xl font-bold tabular-nums">{Number(v).toLocaleString()}</p></div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">These are live counts from MAJH&apos;s own records, not projections. MAJH is early: the numbers are small and honest, and so is the pricing.</p>
      </section>

      <section className="space-y-3 rounded-xl border bg-muted/30 p-6">
        <h2 className="text-xl font-semibold">Ready?</h2>
        <p className="text-sm text-muted-foreground">Make a sponsor account (it takes a minute), add your logo, and order. Questions first? Read the <Link href="/help#paid-sponsorships" className="underline">sponsorship FAQ</Link> or <Link href="/contact" className="underline">contact us</Link>.</p>
        <Button asChild><Link href="/dashboard/sponsors">Start sponsoring</Link></Button>
      </section>
    </div>
  )
}
