import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { sendDiscordDM } from "@/lib/discord"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  Join the open queue (migration 138). The database decides everything (switch, age, handle, pairing);
  this route only adds the one thing a browser can't: when the join makes a match, the player who was
  already waiting gets a Discord DM (if they linked Discord). Their open page hears it through Realtime.
*/
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, reason: "sign_in" }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    game?: string
    format?: string
    platform?: string | null
    source?: Record<string, string>
  }
  if (!body.game || !body.format) return NextResponse.json({ ok: false, reason: "missing" }, { status: 400 })

  // Keep only short string source fields (utm_*, ref, campaign codes).
  const source = Object.fromEntries(
    Object.entries(body.source ?? {})
      .filter(([k, v]) => /^[a-z_]{2,32}$/.test(k) && typeof v === "string")
      .slice(0, 12)
      .map(([k, v]) => [k, v.slice(0, 120)]),
  )

  const { data, error } = await supabase.rpc("queue_join", {
    p_game: body.game,
    p_format: body.format,
    p_platform: body.platform ?? null,
    p_source: source,
  })
  if (error) {
    console.error("[play/join]", error)
    return NextResponse.json({ ok: false, reason: "error" }, { status: 500 })
  }

  const result = data as { ok: boolean; matched?: boolean; room_id?: string; opponent?: string }
  if (result?.matched && result.room_id && result.opponent) {
    const url = `${siteUrl()}/play/room/${result.room_id}`
    // Not awaited past a short wait: a slow Discord must never slow the match.
    await Promise.race([
      sendDiscordDM(result.opponent, "Match found on MAJH! You have 30 seconds to ready up.", { label: "Open match room", url }),
      new Promise((r) => setTimeout(r, 2500)),
    ])
  }
  return NextResponse.json(result)
}
