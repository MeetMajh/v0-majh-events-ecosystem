import { NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import { discordConfigured, registerDiscordCommands } from "@/lib/discord"

export const dynamic = "force-dynamic"

/** Platform admins: (re)register the bot's slash commands, with the queue's games as choices. */
export async function POST() {
  const supabase = await createClient()
  const { data: isAdmin } = await supabase.rpc("is_platform_admin")
  if (isAdmin !== true) return NextResponse.json({ error: "Platform admins only" }, { status: 403 })
  if (!discordConfigured().bot) {
    return NextResponse.json({ error: "Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in Vercel first" }, { status: 400 })
  }
  const { data } = await createAdminClient().rpc("queue_counts")
  try {
    const registered = await registerDiscordCommands((data as { slug: string; name: string; waiting: number; playing: number }[]) ?? [])
    return NextResponse.json({ ok: true, commands: (registered as { name: string }[]).map((c) => c.name) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}

export async function GET() {
  return NextResponse.json(discordConfigured())
}
