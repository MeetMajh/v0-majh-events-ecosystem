import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/server"
import { verifyDiscordRequest } from "@/lib/discord"
import { siteUrl } from "@/lib/site-url"

export const dynamic = "force-dynamic"

/*
  The MAJH Discord bot (D-030: Discord brings players in; the match happens on majhevents.com).
  Set this URL as "Interactions Endpoint URL" in the Discord developer portal:
    https://majhevents.com/api/discord/interactions
  Commands: /spar game:<game>  -> a button to that game's queue, with live counts
            /queue             -> who is waiting / playing, per game
*/

type Option = { name: string; value: string }
type Interaction = {
  type: number
  guild_id?: string
  data?: { name?: string; options?: Option[] }
}
type GameCount = { slug: string; name: string; waiting: number; playing: number }

const EPHEMERAL = 64

function playUrl(slug: string, guild?: string) {
  const u = new URL(slug ? `/play/${slug}` : "/play", siteUrl())
  u.searchParams.set("utm_source", "discord")
  u.searchParams.set("utm_medium", "bot")
  if (guild) u.searchParams.set("utm_campaign", `guild_${guild}`)
  return u.toString()
}

async function counts(): Promise<GameCount[]> {
  const { data } = await createAdminClient().rpc("queue_counts")
  return (data as GameCount[] | null) ?? []
}

export async function POST(request: Request) {
  const raw = await request.text()
  if (!verifyDiscordRequest(raw, request.headers.get("x-signature-ed25519"), request.headers.get("x-signature-timestamp"))) {
    return new NextResponse("invalid request signature", { status: 401 })
  }
  const interaction = JSON.parse(raw) as Interaction

  if (interaction.type === 1) return NextResponse.json({ type: 1 }) // PING

  if (interaction.type === 2) {
    const name = interaction.data?.name
    const games = await counts()

    if (name === "spar") {
      const slug = interaction.data?.options?.find((o) => o.name === "game")?.value
      const game = games.find((g) => g.slug === slug)
      if (!game) {
        return NextResponse.json({ type: 4, data: { flags: EPHEMERAL, content: "That game isn't in the queue yet." } })
      }
      const waiting = game.waiting === 1 ? "1 player is waiting" : `${game.waiting} players are waiting`
      return NextResponse.json({
        type: 4,
        data: {
          flags: EPHEMERAL,
          content: `**${game.name}** casual spar: unranked, no prizes. ${waiting}, ${game.playing} playing now.\nJoin the queue, ready up, and you'll get your opponent's ID to play.`,
          components: [{ type: 1, components: [{ type: 2, style: 5, label: `Queue for ${game.name}`, url: playUrl(game.slug, interaction.guild_id) }] }],
        },
      })
    }

    if (name === "queue") {
      const lines = games.map((g) => `**${g.name}**: ${g.waiting} waiting, ${g.playing} playing`)
      return NextResponse.json({
        type: 4,
        data: {
          content: `MAJH open queue right now:\n${lines.join("\n") || "No games yet."}`,
          components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open the queue", url: playUrl("", interaction.guild_id) }] }],
          allowed_mentions: { parse: [] },
        },
      })
    }

    return NextResponse.json({ type: 4, data: { flags: EPHEMERAL, content: "Unknown command." } })
  }

  return NextResponse.json({ type: 4, data: { flags: EPHEMERAL, content: "Not supported." } })
}
