"use client"

import { useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/*
  Every tournament overlay (OBS browser source) mounts this. It follows the tournament's broadcast
  state (public.tournament_broadcast_state, written only by broadcast_control from
  /dashboard/admin/broadcast):
    - "Show Technical Difficulties" covers the overlay with a standby slate;
    - "Refresh All Overlays" reloads every open overlay;
    - the saved theme colours are exposed as CSS variables (--overlay-primary / --overlay-accent).
*/

export type BroadcastState = {
  tournament_id?: string
  tournament_slug?: string
  tournament_name?: string
  overlay?: Record<string, unknown>
  scene?: string | null
  on_air?: boolean
  technical_difficulties?: boolean
  refresh_epoch?: number
  feature_match_id?: string | null
  backup_match_id?: string | null
  found?: boolean
}

export function useBroadcastState(tournament: string | null | undefined) {
  const [state, setState] = useState<BroadcastState | null>(null)
  useEffect(() => {
    if (!tournament) return
    const supabase = createClient()
    let live = true
    const load = () =>
      supabase.rpc("broadcast_state", { p_tournament: tournament }).then(({ data }) => {
        if (live) setState((data as BroadcastState) ?? null)
      })
    load()
    const ch = supabase
      .channel(`broadcast-state-${tournament}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tournament_broadcast_state" }, load)
      .subscribe()
    return () => { live = false; supabase.removeChannel(ch) }
  }, [tournament])
  return state
}

export function BroadcastStateLayer({ tournament }: { tournament: string | null | undefined }) {
  const state = useBroadcastState(tournament)
  const firstEpoch = useRef<number | null>(null)

  useEffect(() => {
    if (state?.refresh_epoch === undefined) return
    if (firstEpoch.current === null) { firstEpoch.current = state.refresh_epoch; return }
    if (state.refresh_epoch !== firstEpoch.current) window.location.reload()
  }, [state?.refresh_epoch])

  useEffect(() => {
    const o = state?.overlay || {}
    const root = document.documentElement
    if (typeof o.primaryColor === "string") root.style.setProperty("--overlay-primary", o.primaryColor)
    if (typeof o.accentColor === "string") root.style.setProperty("--overlay-accent", o.accentColor)
  }, [state?.overlay])

  if (!state?.technical_difficulties) return null
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 text-white">
      <div className="text-center">
        <p className="text-5xl font-black tracking-tight">We'll be right back</p>
        <p className="mt-3 text-xl text-white/70">Technical difficulties{state.tournament_name ? ` · ${state.tournament_name}` : ""}</p>
      </div>
    </div>
  )
}
