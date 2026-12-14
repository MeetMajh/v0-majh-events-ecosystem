"use client"

import { useParams } from "next/navigation"
import { useBroadcastState } from "@/components/overlay/broadcast-state-layer"

/*
  One OBS browser source that follows the Scenes buttons on the broadcast desk (match, standings, bracket).
  Add it once at 1920x1080; switching scenes on the desk changes what it shows, live.
*/
const SCENE_SRC: Record<string, (slug: string) => string> = {
  match: (s) => `/overlay/tournament/${s}/match`,
  standings: (s) => `/overlay/tournament/${s}/standings`,
  bracket: (s) => `/overlay/tournament/${s}/bracket`,
}

export default function SceneOverlayPage() {
  const { slug } = useParams<{ slug: string }>()
  const state = useBroadcastState(slug)
  const scene = state?.scene && SCENE_SRC[state.scene] ? state.scene : "match"
  return (
    <iframe key={scene} src={SCENE_SRC[scene](slug)} title={`Scene: ${scene}`}
      style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", border: 0, background: "transparent" }} />
  )
}
