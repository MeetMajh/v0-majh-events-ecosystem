import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { TipsDashboard } from "@/components/tips/tips-dashboard"
import { createClient } from "@/lib/supabase/server"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"
export const metadata = { title: "Tips | MAJH" }

/* /dashboard/tips (migration 211): accept tips, share the link, see what came in and what went out. */
export default async function TipsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/tips")
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host")
  const origin = host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : siteUrl()
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Tips</h1>
        <p className="text-sm text-muted-foreground">Money viewers send you directly. MAJH takes no fee on tips.</p>
      </div>
      <TipsDashboard userId={user.id} origin={origin} />
    </div>
  )
}
