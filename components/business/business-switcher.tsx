import { createClient } from "@/lib/supabase/server"
import { activeBusiness, myBusinesses } from "@/lib/business"
import { setActiveBusiness } from "@/lib/business-actions"

/** A plain form: pick a business you belong to. Hidden when you belong to only one. */
export async function BusinessSwitcher() {
  const supabase = await createClient()
  const [list, current] = await Promise.all([myBusinesses(supabase), activeBusiness(supabase)])
  if (list.length < 2 || !current) return null
  return (
    <form action={setActiveBusiness} className="flex items-center gap-2 text-sm">
      <label htmlFor="business" className="text-muted-foreground">Acting for</label>
      <select id="business" name="business" defaultValue={current.slug}
        className="rounded-md border border-input bg-background px-2 py-1 text-sm">
        {list.map((b) => (
          <option key={b.tenantId} value={b.slug}>{b.name}{b.role === "platform" ? " (platform)" : ""}</option>
        ))}
      </select>
      <button className="rounded-md border border-input px-2 py-1 text-xs hover:bg-accent">Switch</button>
    </form>
  )
}
