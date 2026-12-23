import Link from "next/link"
import { redirect } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { CreateStoreForm } from "@/components/stores/store-admin"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "My stores | MAJH" }

/* /dashboard/store: the stores this person works at (store_staff) and the form to open a new one (store_create). */
export default async function MyStoresPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/store")
  const { data } = await supabase.from("store_staff").select("role, store:stores(id, name, slug, city, is_public)").eq("user_id", user.id)
  const rows = (data ?? []).map((r) => ({ role: r.role as string, store: (Array.isArray(r.store) ? r.store[0] : r.store) as { id: string; name: string; slug: string; city: string | null; is_public: boolean } | null })).filter((r) => r.store)
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Game stores</h1>
        <p className="text-sm text-muted-foreground">Your store as a place on MAJH: the floor, tables and stations, bookings, event nights, staff shifts and the shelf.</p>
      </div>
      {rows.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map(({ role, store }) => (
            <Link key={store!.id} href={`/dashboard/store/${store!.id}`}>
              <Card className="h-full hover:border-primary">
                <CardHeader><CardTitle className="text-lg">{store!.name}</CardTitle><CardDescription>/stores/{store!.slug}{store!.city ? ` · ${store!.city}` : ""}</CardDescription></CardHeader>
                <CardContent className="flex gap-2"><Badge variant="secondary">{role}</Badge>{!store!.is_public && <Badge variant="outline">Not listed</Badge>}</CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
      <CreateStoreForm />
    </div>
  )
}
