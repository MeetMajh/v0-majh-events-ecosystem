import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"

/* Disconnect your Discord from your MAJH account. */
export async function DELETE() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "Sign in first." }, { status: 401 })
  await createAdminClient().from("discord_accounts").delete().eq("user_id", user.id)
  return NextResponse.json({ ok: true })
}
