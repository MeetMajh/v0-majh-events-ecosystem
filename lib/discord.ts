import "server-only"
import { createPublicKey, verify } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/server"

/*
  Discord (D-030: advertising and notifications, never infrastructure).

  - The bot answers slash commands over HTTPS (/api/discord/interactions), so it needs no always-on
    server: Discord POSTs each command, signed with the application's public key.
  - It sends "match found" as a direct message to players who signed in with (or linked) Discord.
    Discord only delivers a bot DM to someone who shares a server with the bot, so the DM is a
    bonus: the web page (Realtime + browser notification) is what every player gets.
  - Nothing in the queue waits on Discord: every call here fails soft.

  Environment (Vercel):
    DISCORD_APPLICATION_ID   General Information -> Application ID
    DISCORD_PUBLIC_KEY       General Information -> Public Key
    DISCORD_BOT_TOKEN        Bot -> Reset Token (keep secret)
*/

const API = "https://discord.com/api/v10"

export function discordConfigured() {
  return {
    interactions: Boolean(process.env.DISCORD_PUBLIC_KEY?.trim()),
    bot: Boolean(process.env.DISCORD_BOT_TOKEN?.trim() && process.env.DISCORD_APPLICATION_ID?.trim()),
  }
}

/** Ed25519 check of an interaction (X-Signature-Ed25519 over timestamp + raw body). */
export function verifyDiscordRequest(rawBody: string, signature: string | null, timestamp: string | null): boolean {
  const hex = process.env.DISCORD_PUBLIC_KEY?.trim()
  if (!hex || !signature || !timestamp || !/^[0-9a-f]{64}$/i.test(hex) || !/^[0-9a-f]{128}$/i.test(signature)) return false
  try {
    // Raw 32-byte Ed25519 key wrapped as SPKI DER.
    const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(hex, "hex")])
    const key = createPublicKey({ key: der, format: "der", type: "spki" })
    return verify(null, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, "hex"))
  } catch {
    return false
  }
}

async function botFetch(path: string, init: RequestInit = {}) {
  const token = process.env.DISCORD_BOT_TOKEN?.trim()
  if (!token) throw new Error("DISCORD_BOT_TOKEN is not set")
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Discord ${init.method ?? "GET"} ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.status === 204 ? null : res.json()
}

/** The Discord user ID of a MAJH user who signed in with, or linked, Discord. */
export async function discordIdFor(userId: string): Promise<string | null> {
  // linked on the profile, or signed in with Discord (migration 174)
  const { data } = await createAdminClient().rpc("discord_ids_for", { p_users: [userId] })
  return ((data as { discord_user_id: string | null }[] | null) ?? [])[0]?.discord_user_id ?? null
}

/** DM a player; false (never an error) when they have no Discord or Discord refuses. */
export async function sendDiscordDM(userId: string, content: string, link?: { label: string; url: string }): Promise<boolean> {
  if (!discordConfigured().bot) return false
  try {
    const discordId = await discordIdFor(userId)
    if (!discordId) return false
    const channel = (await botFetch("/users/@me/channels", { method: "POST", body: JSON.stringify({ recipient_id: discordId }) })) as { id: string }
    await botFetch(`/channels/${channel.id}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content,
        allowed_mentions: { parse: [] },
        ...(link
          ? { components: [{ type: 1, components: [{ type: 2, style: 5, label: link.label, url: link.url }] }] }
          : {}),
      }),
    })
    return true
  } catch (err) {
    console.warn("[discord] DM not sent:", err instanceof Error ? err.message : err)
    return false
  }
}

/** The slash commands: one set for the queue and the tournament bridge (lib/discord/core.ts). */
export async function registerDiscordCommands() {
  const { registerCommands } = await import("@/lib/discord/core")
  return registerCommands()
}
