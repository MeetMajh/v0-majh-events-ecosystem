import { EmbedStore } from "@/components/stores/embed-store"
import { createClient } from "@/lib/supabase/server"
import type { Floor } from "@/lib/stores"

export const dynamic = "force-dynamic"
export const metadata = { title: "Store widget", robots: { index: false } }

/*
  /embed/store/<slug>?key=pk_store_...&host=https://www.thestore.com (migration 198): what the one-line widget
  (public/widget/majh-store.js) opens on a store's own website. The key must be this store's and the host page must be on
  its allowed list (store_widget_boot); otherwise it says why instead of showing anything.
*/
export default async function EmbedStorePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ key?: string; host?: string }> }) {
  const { slug } = await params
  const { key = "", host = "" } = await searchParams
  const supabase = await createClient()
  const { data: boot } = await supabase.rpc("store_widget_boot", { p_key: key, p_host: host })
  const b = boot as { ok: boolean; reason?: string; store?: string } | null
  if (!b?.ok || b.store !== slug) {
    return (
      <div className="p-4 text-sm">
        <p className="font-semibold">This MAJH widget isn't set up for this website.</p>
        <p className="text-muted-foreground">{b?.reason === "host_not_allowed" ? `The store hasn't added ${host || "this website"} to its widget settings on MAJH.` : "The widget key doesn't belong to this store."} The store's owner can fix this under Website widget on MAJH.</p>
      </div>
    )
  }
  const [{ data: floor }, { data: events }] = await Promise.all([
    supabase.rpc("store_floor", { p_store: slug, p_at: null, p_layout: null }),
    supabase.rpc("store_events", { p_store: slug }),
  ])
  return <EmbedStore floor={floor as Floor} events={(events as never[]) ?? []} widgetKey={key} host={host} />
}
