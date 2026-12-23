import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "Game stores on MAJH",
  description: "Find a game store: book a table or gaming station, see tonight's events, check the shelf.",
}

/* /stores (public, migration 198): every public store, from store_directory(). */
type Row = { id: string; slug: string; name: string; tagline: string | null; city: string | null; region: string | null; logo_url: string | null; tables: number; stations: number; upcoming: number }

export default async function StoresPage() {
  const supabase = await createClient()
  const [{ data }, { data: { user } }] = await Promise.all([supabase.rpc("store_directory"), supabase.auth.getUser()])
  const stores = (data as Row[] | null) ?? []
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Game stores</h1>
          <p className="text-muted-foreground">Walk in online: book a table or station, see what's on tonight, and hold something from the shelf for pickup.</p>
        </div>
        <Button asChild><Link href={user ? "/dashboard/store" : "/auth/login?next=/dashboard/store"}>Run a store on MAJH</Link></Button>
      </div>
      {stores.length === 0 && (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">No stores are listed yet. Store owners can open theirs in a few minutes with “Run a store on MAJH”.</CardContent></Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {stores.map((s) => (
          <Link key={s.id} href={`/stores/${s.slug}`}>
            <Card className="h-full transition hover:border-primary">
              <CardHeader className="flex-row items-center gap-3 space-y-0">
                {s.logo_url && /^https:\/\//.test(s.logo_url) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.logo_url} alt="" className="h-12 w-12 rounded object-cover" />
                )}
                <div><CardTitle className="text-lg">{s.name}</CardTitle><CardDescription>{[s.city, s.region].filter(Boolean).join(", ") || s.tagline}</CardDescription></div>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                {s.tables} tables · {s.stations} gaming stations · {s.upcoming} upcoming event{s.upcoming === 1 ? "" : "s"}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
