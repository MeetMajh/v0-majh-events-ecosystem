import Link from "next/link"
import { redirect } from "next/navigation"
import { Button } from "@/components/ui/button"
import { MyStoreLife, type Life, type MyOrder } from "@/components/stores/my-store-life"
import { createClient } from "@/lib/supabase/server"
import { MyDownloads, type DigitalItem } from "@/components/stores/my-downloads"

const DOWNLOAD_REASONS: Record<string, string> = {
  not_paid: "That order isn't paid (or was refunded), so its download is closed.",
  download_limit: "You've reached the download limit for that item. Ask the store if you need it again.",
  no_file: "The store hasn't attached the file yet. It will be here as soon as they do.",
  not_found: "That download isn't yours or no longer exists.",
}

export const dynamic = "force-dynamic"
export const metadata = { title: "My store visits | MAJH" }

/* /dashboard/my-store: tonight's table and seat, bookings, pickup holds and shifts (my_store_life, migration 197). */
export default async function MyStorePage({ searchParams }: { searchParams: Promise<{ paid?: string; pending?: string; download?: string }> }) {
  const { paid, pending, download } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/my-store")
  const [{ data }, { data: orders }, { data: digital }] = await Promise.all([supabase.rpc("my_store_life"), supabase.rpc("my_store_orders"), supabase.rpc("my_digital_items")])
  const life = (data as Life | null) ?? { seats: [], bookings: [], shifts: [], holds: [], stores: [] }
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-2xl font-bold">My store visits</h1>
          <p className="text-sm text-muted-foreground">Your table at tonight's event, bookings, things held for pickup, and shifts if you work at a store.</p></div>
        <Button asChild variant="outline"><Link href="/stores">Find a store</Link></Button>
      </div>
      {pending && /^SO-\d{4}-\d+$/.test(pending) && (
        <p className="rounded border border-sky-500/40 bg-sky-500/5 p-3 text-sm">
          The card payment for order {pending} is still being confirmed. It shows here as paid as soon as it is, usually within a few minutes; nothing more to do.
        </p>
      )}
      {download && (
        <p className="rounded border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          {DOWNLOAD_REASONS[download] ?? "That download isn't available."}
        </p>
      )}
      <MyDownloads items={(digital as DigitalItem[] | null) ?? []} />
      <MyStoreLife life={life} orders={(orders as MyOrder[] | null) ?? []} paid={paid && /^SO-\d{4}-\d+$/.test(paid) ? paid : undefined} />
    </div>
  )
}
