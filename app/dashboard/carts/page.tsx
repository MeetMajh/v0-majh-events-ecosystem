import { redirect } from "next/navigation"
import { YourCarts, type SavedCart } from "@/components/stores/your-carts"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Your carts | MAJH" }

/* /dashboard/carts: every store cart on the account (my_carts, migration 231); each store is checked out on its own. */
export default async function CartsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/carts")
  const { data } = await supabase.rpc("my_carts")
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Your carts</h1>
        <p className="text-sm text-muted-foreground">One cart per store, kept on your account. Each store checks out on its own, with its own payment and pickup.</p>
      </div>
      <YourCarts initial={(data as SavedCart[] | null) ?? []} />
    </div>
  )
}
