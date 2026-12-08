"use server"

import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { ACTIVE_BUSINESS_COOKIE, myBusinesses } from "@/lib/business"

/** Remember which business the person is acting for. Only one they belong to can be chosen. */
export async function setActiveBusiness(formData: FormData): Promise<void> {
  const slug = String(formData.get("business") ?? "")
  const supabase = await createClient()
  const list = await myBusinesses(supabase)
  if (!list.some((b) => b.slug === slug)) return
  ;(await cookies()).set(ACTIVE_BUSINESS_COOKIE, slug, { path: "/", sameSite: "lax", httpOnly: true, maxAge: 60 * 60 * 24 * 365 })
  revalidatePath("/dashboard", "layout")
}
