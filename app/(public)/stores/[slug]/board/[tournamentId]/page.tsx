import { AccessNotice } from "@/components/access-notice"
import { PairingsScreen } from "@/components/stores/pairings-screen"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Pairings and tables" }

/*
  /stores/<slug>/board/<tournament>: the screen on the store's TV during an event (store_event_board, migration 198).
  Table, seat 1 vs seat 2, sorted by table; refreshes itself when pairings or results change. Names only, like a printed
  pairings sheet; no ids, emails or money.
*/
export default async function BoardPage({ params }: { params: Promise<{ slug: string; tournamentId: string }> }) {
  const { slug, tournamentId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(tournamentId)) return <AccessNotice title="Event not found" reason="This link is incomplete." backHref={`/stores/${slug}`} backLabel="Back to the store" />
  const supabase = await createClient()
  const { data } = await supabase.rpc("store_event_board", { p_tournament: tournamentId })
  const b = data as { ok: boolean; store: { slug: string } | null } | null
  if (!b?.ok) return <AccessNotice title="Event not found" reason="This tournament doesn't exist or was removed." backHref={`/stores/${slug}`} backLabel="Back to the store" />
  if (!b.store || b.store.slug !== slug) return <AccessNotice title="Not at this store" reason="This tournament isn't linked to this store." backHref={`/stores/${slug}`} backLabel="Back to the store" />
  return <PairingsScreen tournamentId={tournamentId} initial={data as never} />
}
