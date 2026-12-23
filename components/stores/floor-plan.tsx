"use client"

import { useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { STATE_STYLE, reasonText, type Box, type Floor, type Unit } from "@/lib/stores"

/*
  The store floor (migrations 196-197). Rooms are drawn to scale (1 square = 1 foot). Furniture (a six-foot table) holds its
  playable units (Table 01 + Table 02), each drawn with its two seats; stations and other free-standing units have their own
  box. Colours are each unit's live state from store_floor. With `editable`, owners drag and resize, place unplaced units,
  add furniture and save the layout with store_layout_save (any of the store's named layouts, or a new one).
*/
type Props = { floor: Floor; editable?: boolean; selected?: string | null; onSelect?: (unit: Unit) => void; compact?: boolean }

export function FloorPlan({ floor, editable = false, selected, onSelect, compact = false }: Props) {
  const router = useRouter()
  const [room, setRoom] = useState(floor.rooms[0]?.id ?? null)
  const [pos, setPos] = useState<Record<string, Box>>(floor.layout.positions ?? {})
  const [dirty, setDirty] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pick, setPick] = useState<string | null>(null)
  const [newName, setNewName] = useState("")
  const [fKind, setFKind] = useState("six_ft_table")
  const [fLabel, setFLabel] = useState("")
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; mode: "move" | "size"; sx: number; sy: number; box: Box } | null>(null)

  const r = floor.rooms.find((x) => x.id === room) ?? floor.rooms[0]
  const unitsByFurniture = useMemo(() => {
    const m: Record<string, Unit[]> = {}
    for (const u of floor.units) if (u.furniture) (m[u.furniture] ??= []).push(u)
    return m
  }, [floor.units])
  const inRoom = (b: Box | undefined, fallbackRoom: string | null) => (b?.room ?? fallbackRoom) === r?.id
  const furniture = floor.furniture.filter((f) => pos[f.id] && inRoom(pos[f.id], f.room))
  const loose = floor.units.filter((u) => !u.furniture && pos[u.id] && inRoom(pos[u.id], u.room))
  const unplaced = floor.units.filter((u) => u.active && !pos[u.id] && (!u.furniture || !pos[u.furniture]))
  const unplacedFurniture = floor.furniture.filter((f) => !pos[f.id])

  function startDrag(e: React.PointerEvent, id: string, mode: "move" | "size") {
    if (!editable) return
    e.stopPropagation(); e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { id, mode, sx: e.clientX, sy: e.clientY, box: { ...pos[id] } }
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current
    if (!d || !area.current || !r) return
    const rect = area.current.getBoundingClientRect()
    const dx = Math.round(((e.clientX - d.sx) / rect.width) * r.width)
    const dy = Math.round(((e.clientY - d.sy) / rect.height) * r.height)
    const b = d.box
    const next = d.mode === "move"
      ? { ...b, x: Math.max(0, Math.min(r.width - b.w, b.x + dx)), y: Math.max(0, Math.min(r.height - b.h, b.y + dy)) }
      : { ...b, w: Math.max(1, Math.min(r.width - b.x, b.w + dx)), h: Math.max(1, Math.min(r.height - b.y, b.h + dy)) }
    setPos((p) => ({ ...p, [d.id]: next })); setDirty(true)
  }
  function endDrag() { drag.current = null }

  async function save(activate: boolean, asNew?: string) {
    setBusy(true); setNote(null)
    const { data, error } = await createClient().rpc("store_layout_save", {
      p_store: floor.store.id, p_layout: asNew ? null : floor.layout.id, p_name: asNew ?? floor.layout.name ?? "Layout", p_positions: pos, p_activate: activate,
    })
    setBusy(false)
    const d = data as { ok: boolean; reason?: string } | null
    if (error || !d?.ok) { setNote(error?.message ?? reasonText(d?.reason)); return }
    setDirty(false); setNote(asNew ? `Saved as “${asNew}”.` : "Layout saved."); setNewName("")
    router.refresh()
  }
  async function switchLayout(id: string, activate: boolean) {
    if (activate) {
      setBusy(true)
      const { data } = await createClient().rpc("store_layout_save", { p_store: floor.store.id, p_layout: id, p_name: null, p_positions: null, p_activate: true })
      setBusy(false)
      const d = data as { ok: boolean; reason?: string } | null
      if (!d?.ok) { setNote(reasonText(d?.reason)); return }
    }
    const u = new URL(window.location.href); u.searchParams.set("layout", id); router.push(u.pathname + u.search)
  }
  async function addFurniture() {
    setBusy(true); setNote(null)
    const { data, error } = await createClient().rpc("store_furniture_set", {
      p_store: floor.store.id, p_furniture: null, p_kind: fKind, p_label: fLabel.trim(), p_room: r?.id ?? null, p_with_units: true, p_remove: false,
    })
    setBusy(false)
    const d = data as { ok: boolean; reason?: string } | null
    if (error || !d?.ok) { setNote(error?.message ?? reasonText(d?.reason)); return }
    setFLabel(""); setNote("Added at the top-left corner of the room. Drag it into place and save."); router.refresh()
  }
  async function removeFurniture(id: string) {
    if (!confirm("Remove this piece of furniture? Its tables stay and can be placed again.")) return
    const { data } = await createClient().rpc("store_furniture_set", { p_store: floor.store.id, p_furniture: id, p_kind: null, p_label: "x", p_room: null, p_with_units: false, p_remove: true })
    const d = data as { ok: boolean; reason?: string } | null
    setNote(d?.ok ? "Removed." : reasonText(d?.reason)); router.refresh()
  }
  function place(id: string, w: number, h: number) {
    setPos((p) => ({ ...p, [id]: { room: r?.id, x: 1, y: 1, w, h, r: 0 } })); setDirty(true)
  }

  if (!r) return <p className="text-sm text-muted-foreground">This store has no rooms yet.</p>
  const pct = (b: Box) => ({ left: `${(b.x / r.width) * 100}%`, top: `${(b.y / r.height) * 100}%`, width: `${(b.w / r.width) * 100}%`, height: `${(b.h / r.height) * 100}%` })

  const unitCell = (u: Unit) => {
    const s = STATE_STYLE[u.live.state]
    const sel = selected === u.id
    return (
      <button key={u.id} type="button" onClick={(e) => { e.stopPropagation(); if (!drag.current) onSelect?.(u) }}
        title={`${u.kind_label} ${u.code} · ${s.label}${u.live.note ? ` · ${u.live.note}` : ""}`}
        className={`flex min-w-0 flex-1 flex-col items-center justify-center rounded border text-[10px] leading-tight ${s.cls} ${sel ? "ring-2 ring-primary" : ""} ${onSelect ? "cursor-pointer" : "cursor-default"}`}>
        <span className="font-semibold">{u.code}</span>
        {!compact && u.family === "tabletop" && u.seats <= 4 && <span className="opacity-70">{Array.from({ length: u.seats }, (_, i) => `P${i + 1}`).join("·")}</span>}
        {!compact && u.family === "station" && <span className="opacity-70">{String(u.config?.model || u.config?.hardware || "Station")}</span>}
        {u.is_feature && <span className="text-[9px]">★</span>}
      </button>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {floor.rooms.length > 1 && floor.rooms.map((x) => (
          <Button key={x.id} size="sm" variant={x.id === r.id ? "default" : "outline"} onClick={() => setRoom(x.id)}>{x.name}</Button>
        ))}
        {floor.layouts.length > 0 && (floor.staff || editable) && (
          <select aria-label="Layout" className="h-8 rounded-md border bg-background px-2 text-sm" value={floor.layout.id ?? ""}
            onChange={(e) => switchLayout(e.target.value, false)}>
            {floor.layouts.map((l) => <option key={l.id} value={l.id}>{l.name}{l.active ? " (in use)" : ""}</option>)}
          </select>
        )}
        {editable && floor.layout.id && !floor.layouts.find((l) => l.id === floor.layout.id)?.active && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => switchLayout(floor.layout.id!, true)}>Use this layout now</Button>
        )}
        <span className="ml-auto flex flex-wrap gap-1">
          {Object.entries(STATE_STYLE).map(([k, v]) => <Badge key={k} variant="outline" className={`text-[10px] ${v.cls}`}>{v.label}</Badge>)}
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border">
      <div ref={area} onPointerMove={onMove} onPointerUp={endDrag} onPointerCancel={endDrag}
        className={`relative w-full select-none bg-muted/30 ${editable ? "touch-none" : ""}`}
        style={{ minWidth: r.width * (compact ? 12 : 17), aspectRatio: `${r.width} / ${r.height}`, backgroundImage: editable ? "linear-gradient(to right, hsl(var(--border)) 1px, transparent 1px), linear-gradient(to bottom, hsl(var(--border)) 1px, transparent 1px)" : undefined, backgroundSize: editable ? `${100 / r.width * 2}% ${100 / r.height * 2}%` : undefined }}>
        {furniture.map((f) => {
          const b = pos[f.id]; const units = (unitsByFurniture[f.id] ?? []).sort((a, z) => a.number - z.number)
          return (
            <div key={f.id} style={pct(b)} onPointerDown={(e) => { if (editable) setPick(f.id); startDrag(e, f.id, "move") }}
              className={`absolute flex flex-col overflow-hidden rounded-md border bg-background/90 p-0.5 shadow-sm ${editable ? "cursor-move" : ""} ${pick === f.id ? "ring-2 ring-primary" : ""}`}
              onClick={() => editable && setPick(f.id)}>
              <span className="truncate px-0.5 text-[9px] text-muted-foreground">{f.label}{units.length === 0 && f.kind_label.toLowerCase() !== f.label.toLowerCase() && !f.label.toLowerCase().startsWith(f.kind_label.split(" ")[0].toLowerCase()) ? ` · ${f.kind_label}` : ""}</span>
              {units.length > 0 && <div className="flex min-h-0 flex-1 gap-0.5">{units.map(unitCell)}</div>}
              {editable && pick === f.id && <span onPointerDown={(e) => startDrag(e, f.id, "size")} className="absolute bottom-0 right-0 h-2 w-2 cursor-se-resize rounded-tl bg-primary" aria-label="Resize" />}
            </div>
          )
        })}
        {loose.map((u) => {
          const b = pos[u.id]
          return (
            <div key={u.id} style={pct(b)} onPointerDown={(e) => { if (editable) setPick(u.id); startDrag(e, u.id, "move") }} className={`absolute flex p-0.5 ${editable ? "cursor-move" : ""}`}>
              {unitCell(u)}
              {editable && pick === u.id && <span onPointerDown={(e) => startDrag(e, u.id, "size")} className="absolute bottom-0 right-0 h-2 w-2 cursor-se-resize rounded-tl bg-primary" aria-label="Resize" />}
            </div>
          )
        })}
      </div>
      </div>
      <p className="text-xs text-muted-foreground">{r.name}: {r.width} × {r.height} ft. Each match table seats Player 1 and Player 2; a six-foot table usually holds two match tables.</p>

      {editable && (
        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!dirty || busy} onClick={() => save(false)}>Save “{floor.layout.name}”</Button>
            <Input className="h-8 w-48" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Or save as… (e.g. Large tournament)" />
            <Button size="sm" variant="outline" disabled={!newName.trim() || busy} onClick={() => save(false, newName.trim())}>Save as new layout</Button>
            {pick && floor.furniture.some((f) => f.id === pick) && <Button size="sm" variant="ghost" onClick={() => removeFurniture(pick)}>Remove selected furniture</Button>}
            {dirty && <span className="text-xs text-amber-600">Unsaved changes</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Furniture kind" className="h-8 rounded-md border bg-background px-2 text-sm" value={fKind} onChange={(e) => setFKind(e.target.value)}>
              {floor.furniture_kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}{k.units ? ` (adds ${k.units} ${k.unit_kind === "station" ? "station" : k.unit_kind === "pod" ? "pod" : "match table"}${k.units > 1 ? "s" : ""})` : ""}</option>)}
            </select>
            <Input className="h-8 w-32" value={fLabel} onChange={(e) => setFLabel(e.target.value)} placeholder="Label, e.g. F17" maxLength={24} />
            <Button size="sm" variant="outline" disabled={!fLabel.trim() || busy} onClick={addFurniture}>Add furniture</Button>
          </div>
          {(unplaced.length > 0 || unplacedFurniture.length > 0) && (
            <div className="space-y-1">
              <p className="text-xs font-medium">Not on this layout yet (tap to place in {r.name}):</p>
              <div className="flex flex-wrap gap-1">
                {unplacedFurniture.map((f) => <Button key={f.id} size="sm" variant="secondary" onClick={() => place(f.id, floor.furniture_kinds.find((k) => k.kind === f.kind)?.w ?? 6, floor.furniture_kinds.find((k) => k.kind === f.kind)?.h ?? 3)}>{f.label}</Button>)}
                {unplaced.map((u) => <Button key={u.id} size="sm" variant="secondary" onClick={() => place(u.id, u.family === "station" ? 7 : 3, u.family === "station" ? 2 : 3)}>{u.code}</Button>)}
              </div>
            </div>
          )}
          {note && <p className="text-sm">{note}</p>}
        </div>
      )}
      {!editable && note && <p className="text-sm">{note}</p>}
    </div>
  )
}
