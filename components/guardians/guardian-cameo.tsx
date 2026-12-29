"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { usePipMode } from "@/lib/native-screen"
import { GUARDIAN_HIDE } from "@/components/guardians/guardian-dock"

/*
  A Guardian on the page it looks after (migration 240). The row for this path (guardian_cameo_for) says who, which pose, how they arrive,
  what they say and the one thing they offer: a Guardian skill (opens the Guardians with it, "majh:guardian") or a link. A companion can walk
  in to join them (the Stag joining the Lion). It folds into a small portrait after a while; X hides that cameo until its words change.
*/
type Figure = { key: string; name: string; accent: string | null; image: string; title?: string; message?: string | null }
type Cameo = {
  id: number; version: number; entrance: "walk_left" | "walk_right" | "rise" | "peek"; message: string
  guardian: Figure; companion: Figure | null; action: { label: string; skill: string | null; href: string | null } | null
}

const FOLD_AFTER_MS = 20000

export function GuardianCameo() {
  const path = usePathname() ?? "/"
  const pip = usePipMode()
  const [cameo, setCameo] = useState<Cameo | null>(null)
  const [state, setState] = useState<"hidden" | "open" | "folded">("hidden")
  const [companionIn, setCompanionIn] = useState(false)

  useEffect(() => {
    let live = true
    setState("hidden"); setCameo(null); setCompanionIn(false)
    if (GUARDIAN_HIDE.some((r) => r.test(path))) return
    void createClient().rpc("guardian_cameo_for", { p_path: path }).then(({ data }) => {
      const c = data as Cameo | null
      if (!live || !c) return
      const key = `majh:cameo:${c.id}:${c.version}`
      let gone = false, seen = false
      try { gone = localStorage.getItem(key) === "gone"; seen = sessionStorage.getItem(key) === "seen" } catch { /* storage off */ }
      if (gone) return
      setCameo(c)
      // first time this visit: walk in; after that, wait folded in the corner
      setState(seen ? "folded" : "open")
      try { sessionStorage.setItem(key, "seen") } catch { /* storage off */ }
    })
    return () => { live = false }
  }, [path])

  useEffect(() => {
    if (state !== "open" || !cameo) return
    const join = cameo.companion ? setTimeout(() => setCompanionIn(true), 1500) : undefined
    const fold = setTimeout(() => setState("folded"), FOLD_AFTER_MS)
    return () => { if (join) clearTimeout(join); clearTimeout(fold) }
  }, [state, cameo])

  if (!cameo || state === "hidden" || pip) return null
  const g = cameo.guardian
  const dismiss = () => {
    try { localStorage.setItem(`majh:cameo:${cameo.id}:${cameo.version}`, "gone") } catch { /* storage off */ }
    setState("hidden")
  }
  const act = () => {
    if (cameo.action?.skill) window.dispatchEvent(new CustomEvent("majh:guardian", { detail: { skill: cameo.action.skill, label: cameo.action.label } }))
    setState("folded")
  }
  const enterClass = cameo.entrance === "walk_right" ? "majh-walk-right" : cameo.entrance === "walk_left" ? "majh-walk-left" : "majh-rise"

  if (state === "folded") {
    return (
      <button type="button" onClick={() => { setState("open"); setCompanionIn(true) }} aria-label={`${g.name} has something for you`}
        className="majh-rise fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-3 z-40 h-14 w-14 overflow-hidden rounded-full border-2 bg-background shadow-lg transition hover:scale-105 lg:bottom-6"
        style={{ borderColor: g.accent ?? undefined }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={g.image} alt="" className="h-full w-full object-cover object-top" />
      </button>
    )
  }

  return (
    <div className="pointer-events-none fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-2 z-40 flex max-w-[calc(100vw-6rem)] items-end gap-1 lg:bottom-4 lg:left-4">
      <CameoStyles />
      <div className={`relative shrink-0 ${enterClass}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={g.image} alt={g.name} className="majh-idle h-28 w-auto drop-shadow-xl sm:h-40 lg:h-48" />
      </div>
      {cameo.companion && companionIn && (
        <div className="relative -ml-4 shrink-0 majh-walk-left">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cameo.companion.image} alt={cameo.companion.name} className="majh-idle h-24 w-auto drop-shadow-xl sm:h-36 lg:h-44" />
        </div>
      )}
      <div className="majh-bubble pointer-events-auto mb-16 w-64 max-w-full rounded-2xl border-2 bg-background p-3 text-sm shadow-xl sm:mb-24"
        style={{ borderColor: g.accent ?? undefined }} role="status">
        <div className="mb-1 flex items-start justify-between gap-2">
          <p className="text-xs font-semibold" style={{ color: g.accent ?? undefined }}>{g.name}</p>
          <button type="button" onClick={dismiss} aria-label="Don't show this again" className="-mr-1 -mt-1 rounded p-0.5 text-muted-foreground hover:bg-muted"><X className="h-3.5 w-3.5" /></button>
        </div>
        <p>{cameo.message}</p>
        {cameo.companion?.message && companionIn && <p className="majh-bubble mt-1 text-xs italic text-muted-foreground">{cameo.companion.message}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {cameo.action?.skill && (
            <button type="button" onClick={act} className="rounded-full px-3 py-1 text-xs font-medium text-white" style={{ background: g.accent ?? "#6b21a8" }}>{cameo.action.label}</button>
          )}
          {!cameo.action?.skill && cameo.action?.href && (
            <Link href={cameo.action.href} onClick={() => setState("folded")} className="rounded-full px-3 py-1 text-xs font-medium text-white" style={{ background: g.accent ?? "#6b21a8" }}>{cameo.action.label}</Link>
          )}
          <button type="button" onClick={() => setState("folded")} className="text-xs text-muted-foreground hover:underline">Later</button>
        </div>
      </div>
    </div>
  )
}

/* Walk-ins with a step bob, a gentle idle, and nothing moving for people who ask for less motion. */
export function CameoStyles() {
  return (
    <style>{`
@keyframes majh-walk-in-left { 0% { transform: translateX(-130vw) } 100% { transform: translateX(0) } }
@keyframes majh-walk-in-right { 0% { transform: translateX(130vw) } 100% { transform: translateX(0) } }
@keyframes majh-step { 0%,100% { translate: 0 0; rotate: 0deg } 25% { translate: 0 -5px; rotate: -1.5deg } 75% { translate: 0 -5px; rotate: 1.5deg } }
@keyframes majh-rise { 0% { transform: translateY(110%); opacity: 0 } 100% { transform: translateY(0); opacity: 1 } }
@keyframes majh-breathe { 0%,100% { transform: scale(1) } 50% { transform: scale(1.015) } }
@keyframes majh-pop { 0% { transform: scale(.85); opacity: 0 } 100% { transform: scale(1); opacity: 1 } }
.majh-walk-left { animation: majh-walk-in-left 1.6s cubic-bezier(.2,.7,.3,1) both, majh-step .4s ease-in-out 4 }
.majh-walk-right { animation: majh-walk-in-right 1.6s cubic-bezier(.2,.7,.3,1) both, majh-step .4s ease-in-out 4 }
.majh-rise { animation: majh-rise .7s cubic-bezier(.2,.7,.3,1) both }
.majh-idle { transform-origin: bottom center; animation: majh-breathe 4s ease-in-out 2s infinite }
.majh-bubble { transform-origin: bottom left; animation: majh-pop .35s ease-out 1.2s both }
@media (prefers-reduced-motion: reduce) { .majh-walk-left, .majh-walk-right, .majh-rise, .majh-idle, .majh-bubble { animation: none !important } }
`}</style>
  )
}
