"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { callRpc } from "@/lib/overlay-boards"

type FormatRow = { key: string; label: string; value_label: string; starting_value: number; seats_default: number; is_default: boolean }

/* Makes a stand-alone board (a creator's own table) and opens its controller. */
export function NewBoardForm({ formats }: { formats: FormatRow[] }) {
  const router = useRouter()
  const [format, setFormat] = useState(formats.find((f) => f.is_default)?.key ?? formats[0]?.key ?? "")
  const [title, setTitle] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    setBusy(true); setError(null)
    const r = await callRpc("overlay_board_open", { p_kind: "standalone", p_ref: null, p_format: format, p_title: title || null })
    if (!r.ok) { setBusy(false); setError(r.error!); return }
    router.push(`/dashboard/boards/${r.data?.board_id}`)
  }
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <div>
        <Label className="text-xs">Game</Label>
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={format} onChange={(e) => setFormat(e.target.value)}>
          {formats.map((f) => <option key={f.key} value={f.key}>{f.label}: {f.seats_default} seats, {f.value_label} {f.starting_value}</option>)}
        </select>
      </div>
      <div>
        <Label className="text-xs">Title (optional)</Label>
        <Input className="mt-1" maxLength={120} value={title} placeholder="e.g. Pauper Commander night" onChange={(e) => setTitle(e.target.value)} />
      </div>
      <Button type="button" disabled={busy || !format} onClick={create}>Make board</Button>
      {error && <p className="text-sm text-destructive sm:col-span-3">{error}</p>}
    </div>
  )
}
