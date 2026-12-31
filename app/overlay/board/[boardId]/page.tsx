"use client"

import { useParams } from "next/navigation"
import { LowerThirds } from "@/components/overlay/lower-thirds"
import { TipAlerts } from "@/components/overlay/tip-alerts"
import { OverlayInteractive } from "@/components/overlay/interactive"
import { usePlacementAirTime, useBoardState } from "@/lib/overlay-boards"

/*
  OBS browser source for a lower-third board (migration 203): 1920x1080, transparent background. Follows the board live
  and reports sponsor air time every 30 seconds while it is on screen (placement_track, surface "obs").
*/
export default function BoardOverlayPage() {
  const { boardId } = useParams<{ boardId: string }>()
  const valid = /^[0-9a-f-]{36}$/i.test(boardId ?? "")
  const { state, loaded } = useBoardState(valid ? boardId : null)
  usePlacementAirTime(state?.found && state.status === "active" ? state.placements : undefined, "obs")

  if (!valid || (loaded && !state?.found)) {
    return (
      <div className="fixed bottom-6 left-6 rounded-md bg-black/80 px-4 py-2 text-sm text-white">
        This lower-third board doesn&apos;t exist. Copy the overlay link again from the board&apos;s page in MAJH.
      </div>
    )
  }
  if (!state?.found) return null
  if (state.status === "archived") {
    return (
      <div className="fixed bottom-6 left-6 rounded-md bg-black/80 px-4 py-2 text-sm text-white">
        This board is archived. Restore it on its page in MAJH to show it again.
      </div>
    )
  }
  return (
    <>
      <LowerThirds board={state} />
      <TipAlerts boardId={state.id} />
      <OverlayInteractive boardId={state.id} />
    </>
  )
}
