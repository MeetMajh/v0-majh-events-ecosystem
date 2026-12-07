"use server"

import { createClient } from "@/lib/supabase/server"

/*
  Read-only help for the rewards finance screen. Every CHANGE on that screen
  is an intent posted to /api/intents (REWARDS-001); nothing here writes.
*/

export type PlayerMatch = { id: string; username: string | null; display_name: string | null }

/** Find players to award points to, with the caller's own session (RLS decides what they see). */
export async function findPlayers(query: string): Promise<{ players: PlayerMatch[]; error?: string }> {
  const q = (query ?? "").trim()
  // Same rule as Ralph's find_player: the value goes inside a PostgREST or()
  // filter, where commas and brackets would change its meaning.
  if (!/^[\p{L}\p{N} ._-]{2,40}$/u.test(q)) {
    return { players: [], error: "Type 2–40 letters, digits, spaces, dots, dashes or underscores." }
  }
  const supabase = await createClient()
  const pattern = `*${q.replace(/[_]/g, "\\_")}*`
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, display_name")
    .or(`username.ilike.${pattern},display_name.ilike.${pattern}`)
    .limit(10)
  if (error) return { players: [], error: error.message }
  return { players: (data ?? []) as PlayerMatch[] }
}
