"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, X } from "lucide-react"
import { nativeScreen, type AppProblem } from "@/lib/native-screen"

/*
  Inside the MAJH app only: if the last page failed or the page's renderer stopped (the app then restarts its screen),
  say so once, plainly, with what happened and where. Nothing shows in a browser.
*/
const KIND: Record<AppProblem["kind"], string> = {
  renderer_gone: "The page stopped working and MAJH restarted it",
  load_error: "A page couldn't load",
  http_error: "A page answered with an error",
}

export function AppProblemNotice() {
  const [problem, setProblem] = useState<AppProblem | null>(null)
  useEffect(() => {
    const plugin = nativeScreen()
    if (!plugin?.lastProblem) return
    try {
      Promise.resolve(plugin.lastProblem()).then((r) => { if (r?.problem) setProblem(r.problem) }).catch(() => undefined)
    } catch { /* older app */ }
  }, [])
  if (!problem) return null
  let where = problem.url
  try { where = new URL(problem.url).pathname } catch { /* keep as is */ }
  return (
    <div role="alert" className="fixed inset-x-3 top-3 z-[100] rounded-lg border border-amber-500/50 bg-neutral-950/95 p-3 text-sm text-white shadow-xl">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <div className="flex-1">
          <p className="font-medium">{KIND[problem.kind] ?? "Something went wrong"}</p>
          <p className="text-xs text-white/70">
            {problem.detail}{problem.code ? ` (code ${problem.code})` : ""} on {where || "a page"},{" "}
            {new Date(problem.at).toLocaleTimeString()}. If it keeps happening, send a screenshot of this to MAJH support.
          </p>
        </div>
        <button type="button" aria-label="Dismiss" onClick={() => setProblem(null)} className="text-white/60">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
