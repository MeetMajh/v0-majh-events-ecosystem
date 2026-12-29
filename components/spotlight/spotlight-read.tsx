"use client"

import { useEffect } from "react"
import { createClient } from "@/lib/supabase/client"
import { viewerKey } from "@/lib/spotlight"

/* Counts a story as read once a day per viewer (spotlight_track). Draws nothing. */
export function SpotlightRead({ spotlightKey }: { spotlightKey: string }) {
  useEffect(() => { void createClient().rpc("spotlight_track", { p_key: spotlightKey, p_kind: "read", p_viewer: viewerKey() }) }, [spotlightKey])
  return null
}
