"use client"

import { useParams } from "next/navigation"
import { BroadcastStateLayer } from "@/components/overlay/broadcast-state-layer"
import { BracketBoard } from "@/components/overlay/bracket-board"

/* OBS browser source / broadcast scene: the top-cut bracket, or the current Swiss round's pairings. 1920x1080. */
export default function BracketOverlayPage() {
  const { slug } = useParams<{ slug: string }>()
  return (
    <>
      <BroadcastStateLayer tournament={slug} />
      <BracketBoard slug={slug} />
    </>
  )
}
