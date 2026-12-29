"use client"

import { useEffect } from "react"
import { trackSpotlight } from "@/lib/spotlight"

/* Counts a story as read once a day per viewer (spotlight_track). Draws nothing. */
export function SpotlightRead({ spotlightKey }: { spotlightKey: string }) {
  useEffect(() => { void trackSpotlight(spotlightKey, "read") }, [spotlightKey])
  return null
}
