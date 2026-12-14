"use client"

import { useParams } from "next/navigation"
import { BroadcastStateLayer, useBroadcastState } from "@/components/overlay/broadcast-state-layer"

/*
  The feature-table overlay for a tournament: one OBS browser source that always shows whichever
  match is featured (set, backed up and promoted from the tournament controller / broadcast desk).
  When the featured match changes, this switches by itself.
*/
export default function FeatureMatchOverlay() {
  const { slug } = useParams<{ slug: string }>()
  const state = useBroadcastState(slug)
  return (
    <div className="h-screen w-screen bg-transparent">
      <BroadcastStateLayer tournament={slug} />
      {state?.feature_match_id ? (
        <iframe
          key={state.feature_match_id}
          src={`/overlay/match/${state.feature_match_id}`}
          title="Feature match"
          className="h-full w-full border-0 bg-transparent"
          allowTransparency
        />
      ) : null}
    </div>
  )
}
