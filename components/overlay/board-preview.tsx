"use client"

import { useEffect, useRef, useState } from "react"
import { TipAlerts } from "@/components/overlay/tip-alerts"
import { LowerThirds } from "@/components/overlay/lower-thirds"
import type { BoardState } from "@/lib/overlay-boards"

/* The OBS overlay drawn at 1920x1080 and scaled to fit its box, over a checkerboard so transparency shows. */
export function BoardPreview({ board }: { board: BoardState }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.3)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setScale(el.clientWidth / 1920)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-lg border"
         style={{ aspectRatio: "16 / 9", backgroundColor: "#1f2937",
                  backgroundImage: "linear-gradient(45deg,#374151 25%,transparent 25%),linear-gradient(-45deg,#374151 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#374151 75%),linear-gradient(-45deg,transparent 75%,#374151 75%)",
                  backgroundSize: "24px 24px", backgroundPosition: "0 0,0 12px,12px -12px,-12px 0" }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: 1920, height: 1080, transform: `scale(${scale})` }}>
        <LowerThirds board={board} contained />
        <TipAlerts boardId={board.id} contained />
      </div>
    </div>
  )
}
