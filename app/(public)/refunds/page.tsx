import type { Metadata } from "next"
import Link from "next/link"
import { siteBusiness } from "@/lib/site-business"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  title: "Refunds, cancellations and delivery",
  description: "How refunds, cancellations, pickup, downloads, tickets and memberships work on MAJH.",
}

/*
  /refunds (migration 267): the refund, cancellation and delivery policy card networks and acquiring banks look for. The seller's name and
  contact details and every number here come from site_business_info(), which reads the rules the platform enforces, so the page says what
  actually happens. When a rule changes, its row changes and so does this page.
*/
export default async function RefundsPage() {
  const b = await siteBusiness()
  const r = b.rules
  const seller = b.legal_name ?? "MAJH EVENTS LLC"
  const contact = [b.email, b.phone].filter(Boolean).join(" or ")
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="mb-4 text-4xl font-bold text-foreground">Refunds, cancellations and delivery</h1>
      <p className="mb-8 text-muted-foreground">
        This policy covers what {seller} sells on majhevents.com. Some stores on MAJH are run by other businesses: their name is shown on the
        store and at checkout, they are the seller, and their own refund terms apply to what they sell. Refunds go back to the way you paid.
      </p>

      <div className="space-y-8 text-muted-foreground">
        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Store orders for pickup</h2>
          <p>Pay online and collect at the store&apos;s counter; nothing is shipped. Bring your order number or show it in <Link href="/dashboard/my-store" className="text-primary hover:underline">My store visits</Link>.</p>
          <p>A pickup hold you place without paying is kept for {r.hold_days} days, then released. A paid order is kept until you collect it.</p>
          <p>Before you collect, you can cancel a paid order for a full refund. After you collect, tell the store at once about a faulty or wrong item and it will be replaced or refunded.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Digital downloads</h2>
          <p>After payment the file appears in <Link href="/dashboard/my-store" className="text-primary hover:underline">My store visits</Link> under My downloads. Each download link works for {r.download_link_minutes} minutes, and you can download a file up to {r.download_limit} times.</p>
          <p>A download can be refunded before you first download it, or at any time if the file is faulty or not what was described.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Memberships</h2>
          <p>A membership starts as soon as it is paid, and your member card is in <Link href="/dashboard/membership" className="text-primary hover:underline">My membership</Link>. Renewing early adds the time after your current end date.</p>
          <p>You can cancel at any time. A paid membership then stays active until the end of the period you paid for and does not renew; benefits carry on for {r.membership_grace_days} days after a membership ends. If you were charged in error, contact us and the payment is refunded.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Event tickets</h2>
          <p>Tickets appear in <Link href="/dashboard/tickets" className="text-primary hover:underline">My tickets</Link> with a code that is scanned at the door. You can ask for a refund of an unused ticket until the event starts. If an event is cancelled, every ticket is refunded in full.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Table and station bookings</h2>
          <p>Cancel a booking any time before it starts. A booking not checked in {r.no_show_grace_minutes} minutes after it starts is marked as a no-show and the table is released. Booking fees are paid at the front desk.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Tournament entry fees</h2>
          <p>Entry fees are paid straight to the tournament&apos;s organiser, who sets and handles refunds; MAJH does not hold them. See <Link href="/help#pay-the-organiser" className="text-primary hover:underline">paying the organiser</Link>.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Sponsorships</h2>
          <p>A paid sponsorship order can be refunded until any streamer&apos;s share of it has been paid out.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">How refunds are paid</h2>
          <p>Card refunds go back to the card you paid with; your bank decides how soon they appear, usually within a few business days. Wallet payments go back to your MAJH wallet at once. Each order is refunded against its original payment.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-bold text-foreground">Contact</h2>
          <p>
            To ask for a refund or cancel, {contact ? <>contact {seller} at {contact}, </> : null}use the <Link href="/contact" className="text-primary hover:underline">contact page</Link>, or open a case from <Link href="/dashboard/support" className="text-primary hover:underline">My support cases</Link>.
            {b.address ? ` ${seller}, ${b.address}.` : ""}
          </p>
        </section>
      </div>
    </div>
  )
}
