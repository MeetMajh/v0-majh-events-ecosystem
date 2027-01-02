import { redirect } from "next/navigation"
import Link from "next/link"
import { BringYourData } from "@/components/data/bring-your-data"
import { myBusinesses } from "@/lib/business"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Bring your data" }

/*
  /dashboard/data (migration 263): a business's owners and admins (platform admins: any business) bring in what their other systems export
  (customer lists, sales) and take their MAJH books out as a QuickBooks journal. Which businesses appear comes from my_businesses(); every
  read and write is checked again in the database (core.intake_can).
*/
export default async function BringYourDataPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/data")
  const list = await myBusinesses(supabase)
  const platform = list.some((b) => b.role === "platform")
  const businesses = list
    .filter((b) => platform || b.role === "owner" || b.role === "admin")
    .map((b) => ({ id: b.tenantId, name: b.name }))
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Bring your data</h1>
        <p className="text-sm text-muted-foreground">
          Keep the till, shop and books you already use. Export from them, import here, and see customers, members and sales in one place.{" "}
          <Link href="/help#bring-your-data" className="underline">Help</Link> · <Link href="/dashboard/membership/admin" className="underline">Membership programs</Link>
        </p>
      </div>
      <BringYourData businesses={businesses} />
    </div>
  )
}
