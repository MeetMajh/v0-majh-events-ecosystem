"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { DAYS, inZone, money, reasonText, type Floor } from "@/lib/stores"
import { ProductImport, StorePayments, StoreShopify, StoreSync } from "@/components/stores/store-commerce"

/*
  The back office of a store (migrations 196-198): retail (products, stock in/out, pickup holds), store settings
  (profile, hours, booking rules, rooms), the Tigress widget for the store's own website, and creating a store.
  Writes go through store_product_set, store_stock_move, store_hold_update, store_update, store_room_set, store_widget_set.
*/
type Res = { ok: boolean; reason?: string; [k: string]: unknown }
async function call(fn: string, args: Record<string, unknown>): Promise<Res> {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, reason: error.message }
  return (data as Res) ?? { ok: false }
}

// ---------------------------------------------------------------- retail
type Product = { id: string; sku: string; barcode: string | null; name: string; category: string; category_label: string; subcategory: string | null; brand: string | null
  manufacturer: string | null; variant: string | null; condition: string | null; price_cents: number; cost_cents: number | null; tax_category: string | null; reorder_at: number
  supplier: string | null; storage_location: string | null; preorder: boolean; release_date: string | null; active: boolean; image_url: string | null; description: string | null
  on_hand: number; held: number; reorder: boolean; delivery?: "pickup" | "digital"; file_name?: string | null; file_bytes?: number | null
  edition_size?: number | null; stock?: StockPicture }
// migration 235: sold is not delivered. Pickup: on the shelf (counted) - owed (paid, not handed over) - holds - checkout = available.
// Digital: every sale counts against an edition (if set) whether or not it has been downloaded; "owed" = paid, not downloaded yet.
type StockPicture = { on_shelf?: number; held_for_pickup?: number; in_checkout?: number; owed?: number; delivered?: number; available?: number
  sold?: number; edition_size?: number | null; left?: number | null }
function stockLabel(p: Product) {
  const st = p.stock ?? {}
  if (p.delivery === "digital") {
    const parts = [`${st.sold ?? 0} sold`]
    if (st.owed) parts.push(`${st.owed} not downloaded yet`)
    if (st.in_checkout) parts.push(`${st.in_checkout} in checkout`)
    parts.push(p.edition_size ? `${st.left ?? 0} of ${p.edition_size} left` : "unlimited")
    return parts.join(" · ")
  }
  const parts = [`${st.on_shelf ?? p.on_hand} on the shelf`]
  if (st.owed) parts.push(`${st.owed} paid, to hand over`)
  if (st.held_for_pickup) parts.push(`${st.held_for_pickup} held`)
  if (st.in_checkout) parts.push(`${st.in_checkout} in checkout`)
  parts.push(`${st.available ?? Math.max(p.on_hand - p.held, 0)} available`)
  return parts.join(" · ")
}
type Inv = { ok: boolean; reason?: string; manager: boolean; products: Product[]; holds: Array<{ id: string; product: string; sku: string; qty: number; who: string; expires_at: string; created_at: string }>
  moves: Array<{ id: number; product: string; qty: number; reason: string; note: string | null; ref: string | null; who: string | null; at: string }>
  categories: Array<{ key: string; label: string; examples: string }>; tax_categories: string[] }
const CONDITIONS = ["", "sealed", "new", "near_mint", "lightly_played", "moderately_played", "heavily_played", "damaged", "used"]

export function Retail({ floor, platformAdmin = false }: { floor: Floor; platformAdmin?: boolean }) {
  const tz = floor.store.timezone
  const [inv, setInv] = useState<Inv | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [edit, setEdit] = useState<Product | "new" | null>(null)
  const [q, setQ] = useState("")
  const load = useCallback(async () => { setInv((await call("store_inventory", { p_store: floor.store.id })) as unknown as Inv) }, [floor.store.id])
  useEffect(() => { void load() }, [load])

  async function move(p: Product, reason: string) {
    const qtyText = prompt(`${p.name}: how many? (${reason === "receive" ? "received" : reason === "sale" ? "sold at the counter" : reason === "return" ? "returned" : reason === "damage" ? "damaged" : "+ or − to correct the count"})`)
    if (!qtyText) return
    let qty = parseInt(qtyText, 10)
    if (!qty) { setNote(reasonText("bad_qty")); return }
    if (reason === "sale" || reason === "damage") qty = -Math.abs(qty)
    if (reason === "receive" || reason === "return") qty = Math.abs(qty)
    let cost: number | null = null; let n: string | null = null
    if (reason === "receive") { const c = prompt("Unit cost in dollars (optional)"); cost = c ? Math.round(Number(c) * 100) : null; n = prompt("Supplier invoice or PO (optional)") }
    if (reason === "adjust") { n = prompt("Why? (counted, found, lost…)"); if (!n) return }
    const r = await call("store_stock_move", { p_product: p.id, p_qty: qty, p_reason: reason, p_unit_cost_cents: cost, p_note: reason === "adjust" ? n : null, p_ref: reason === "receive" ? n : null })
    setNote(r.ok ? `${p.name}: ${r.on_hand} on hand.` : reasonText(r.reason)); void load()
  }
  async function holdAct(id: string, action: string) {
    const r = await call("store_hold_update", { p_hold: id, p_action: action })
    setNote(r.ok ? (action === "collect" ? "Collected; stock taken off. Ring the sale in your till." : "Hold cancelled.") : reasonText(r.reason)); void load()
  }
  if (!inv) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!inv.ok) return <p className="text-sm">{reasonText(inv.reason)}</p>
  const shown = inv.products.filter((p) => !q || `${p.name} ${p.sku} ${p.barcode ?? ""} ${p.brand ?? ""}`.toLowerCase().includes(q.toLowerCase()))
  const low = inv.products.filter((p) => p.reorder)
  return (
    <div className="space-y-4">
      <StoreOrders floor={floor} onChange={() => void load()} />
      {inv.manager && <CheckoutSetup floor={floor} />}
      {inv.manager && <Suspense fallback={null}><StorePayments storeId={floor.store.id} /></Suspense>}
      {inv.manager && <StoreMoney floor={floor} platformAdmin={platformAdmin} />}
      {inv.manager && <ProductImport storeId={floor.store.id} onDone={() => void load()} />}
      {inv.manager && <Suspense fallback={null}><StoreShopify storeId={floor.store.id} /></Suspense>}
      {inv.manager && <StoreSync storeId={floor.store.id} />}
      {inv.holds.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Waiting for pickup ({inv.holds.length})</CardTitle><CardDescription>Paid at the counter. Collecting takes the stock off the shelf count.</CardDescription></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {inv.holds.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
                <span className="flex-1">{h.qty} × {h.product} <span className="text-muted-foreground">for {h.who} · until {inZone(h.expires_at, tz)}</span></span>
                <Button size="sm" onClick={() => holdAct(h.id, "collect")}>Collected</Button>
                <Button size="sm" variant="ghost" onClick={() => holdAct(h.id, "cancel")}>Cancel</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {low.length > 0 && <p className="rounded border border-amber-500 bg-amber-500/10 p-2 text-sm">Reorder: {low.map((p) => `${p.name} (${p.on_hand})`).join(", ")}</p>}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Products ({inv.products.length})</CardTitle>
          <div className="flex gap-2">
            <Input className="h-8 w-48" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, SKU or barcode" />
            {inv.manager && <Button size="sm" onClick={() => setEdit("new")}>Add product</Button>}
          </div>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {edit && <ProductForm storeId={floor.store.id} product={edit === "new" ? null : edit} inv={inv} onDone={(msg) => { setEdit(null); setNote(msg); void load() }} />}
          {shown.length === 0 && <p className="text-muted-foreground">No products yet. Add the shelf: packs, boxes, sleeves, dice, figures, paints, board games, consoles, apparel.</p>}
          {shown.map((p) => (
            <div key={p.id} className={`flex flex-wrap items-center gap-2 rounded border p-2 ${p.active ? "" : "opacity-60"}`}>
              <span className="w-28 truncate font-mono text-xs">{p.sku}</span>
              <span className="min-w-0 flex-1"><b>{p.name}</b> <span className="text-muted-foreground">{p.category_label}{p.variant ? ` · ${p.variant}` : ""}{p.condition ? ` · ${p.condition.replace(/_/g, " ")}` : ""}</span></span>
              <span>{money(p.price_cents)}</span>
              {inv.manager && p.cost_cents != null && <span className="text-xs text-muted-foreground">cost {money(p.cost_cents)}</span>}
              <Badge variant={p.reorder ? "destructive" : "secondary"} title="Paid orders stay on the shelf count until they are handed over, so a recount includes items set aside for pickup.">{stockLabel(p)}</Badge>
              {p.delivery !== "digital" && <Button size="sm" variant="outline" onClick={() => move(p, "sale")}>Sold</Button>}
              {inv.manager && p.delivery === "digital" && <Button size="sm" variant="outline" onClick={() => setEdit(p)}>Edit</Button>}
              {inv.manager && p.delivery !== "digital" && <>
                <Button size="sm" variant="outline" onClick={() => move(p, "receive")}>Receive</Button>
                <select aria-label="More" className="h-8 rounded-md border bg-background px-1 text-xs" value="" onChange={(e) => {
                  const v = e.target.value; if (!v) return
                  if (v === "edit") setEdit(p); else void move(p, v)
                }}>
                  <option value="">More…</option><option value="edit">Edit</option><option value="return">Customer return</option>
                  <option value="damage">Damaged</option><option value="adjust">Correct the count</option>
                </select>
              </>}
            </div>
          ))}
        </CardContent>
      </Card>
      {inv.moves.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Recent stock changes</CardTitle></CardHeader>
          <CardContent className="space-y-0.5 text-xs">
            {inv.moves.map((m) => <p key={m.id}>{inZone(m.at, tz)} · {m.qty > 0 ? "+" : ""}{m.qty} {m.product} · {m.reason}{m.ref ? ` · ${m.ref}` : ""}{m.note ? ` · ${m.note}` : ""} · {m.who ?? ""}</p>)}
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">“Sold” records a sale rung up in your own till (it keeps the shelf count right). Online orders paid by card or MAJH wallet are recorded in your business's books automatically.</p>
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

function ProductForm({ storeId, product, inv, onDone }: { storeId: string; product: Product | null; inv: Inv; onDone: (msg: string) => void }) {
  const p = product
  const [f, setF] = useState({
    sku: p?.sku ?? "", barcode: p?.barcode ?? "", name: p?.name ?? "", category: p?.category ?? "tcg", subcategory: p?.subcategory ?? "", brand: p?.brand ?? "",
    manufacturer: p?.manufacturer ?? "", variant: p?.variant ?? "", condition: p?.condition ?? "", price: p ? (p.price_cents / 100).toFixed(2) : "",
    cost: p?.cost_cents != null ? (p.cost_cents / 100).toFixed(2) : "", tax_category: p?.tax_category ?? "merchandise", reorder_at: String(p?.reorder_at ?? 0),
    supplier: p?.supplier ?? "", storage_location: p?.storage_location ?? "", preorder: p?.preorder ?? false, release_date: p?.release_date ?? "",
    image_url: p?.image_url ?? "", description: p?.description ?? "", active: p?.active ?? true, delivery: p?.delivery ?? "pickup",
  })
  const [err, setErr] = useState<string | null>(null)
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  async function save() {
    const fields: Record<string, unknown> = { ...f, price_cents: Math.round(Number(f.price) * 100), cost_cents: f.cost ? Math.round(Number(f.cost) * 100) : null, reorder_at: Number(f.reorder_at) || 0 }
    delete fields.price; delete fields.cost
    if (!f.price || Number.isNaN(Number(f.price))) { setErr("Enter a price."); return }
    const r = await call("store_product_set", { p_store: storeId, p_product: p?.id ?? null, p_fields: fields })
    if (!r.ok) { setErr(reasonText(r.reason)); return }
    onDone(p ? `${f.name} saved.` : f.delivery === "digital" ? `${f.name} added. Open it again to attach the file buyers download.` : `${f.name} added. Receive stock to put it on the shelf.`)
  }
  const field = (k: keyof typeof f, label: string, ph = "") => (
    <label className="text-xs">{label}<Input className="mt-1" value={String(f[k])} onChange={(e) => set(k, e.target.value)} placeholder={ph} /></label>
  )
  return (
    <div className="mb-3 grid gap-2 rounded border bg-muted/30 p-3 sm:grid-cols-4">
      {field("sku", "SKU *", "e.g. MTG-FDN-BB")}{field("barcode", "Barcode")}{field("name", "Name *")}
      <label className="text-xs">Category *
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.category} onChange={(e) => set("category", e.target.value)}>
          {inv.categories.map((c) => <option key={c.key} value={c.key} title={c.examples}>{c.label}</option>)}
        </select></label>
      {field("subcategory", "Subcategory", "e.g. Booster box")}{field("brand", "Brand")}{field("manufacturer", "Manufacturer")}{field("variant", "Variant", "e.g. Japanese, Foil")}
      <label className="text-xs">Condition
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.condition} onChange={(e) => set("condition", e.target.value)}>
          {CONDITIONS.map((c) => <option key={c} value={c}>{c ? c.replace(/_/g, " ") : "(not applicable)"}</option>)}
        </select></label>
      {field("price", "Retail price $ *")}{field("cost", "Cost $")}
      <label className="text-xs">Tax category
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.tax_category} onChange={(e) => set("tax_category", e.target.value)}>
          {inv.tax_categories.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
        </select></label>
      {field("reorder_at", "Reorder at (count)")}{field("supplier", "Supplier")}{field("storage_location", "Storage location", "e.g. Back room shelf 3")}
      {field("image_url", "Image link (https)")}
      <label className="text-xs">Release date<Input type="date" className="mt-1" value={f.release_date} onChange={(e) => set("release_date", e.target.value)} /></label>
      <div className="flex items-center gap-3 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.preorder} onChange={(e) => set("preorder", e.target.checked)} /> Pre-order</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> On sale</label>
      </div>
      <label className="text-xs">Delivery
        <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.delivery} onChange={(e) => { set("delivery", e.target.value); if (e.target.value === "digital") { set("category", "digital"); set("tax_category", "digital_goods") } }}>
          <option value="pickup">Picked up at the counter</option>
          <option value="digital">Digital download</option>
        </select></label>
      {f.delivery === "digital" && p && <DigitalFile productId={p.id} fileName={p.file_name ?? null} fileBytes={p.file_bytes ?? null} />}
      {f.delivery === "digital" && p && <EditionSize productId={p.id} size={p.edition_size ?? null} sold={p.stock?.sold ?? 0} />}
      {f.delivery === "digital" && !p && <p className="text-xs text-muted-foreground sm:col-span-3">Add the product first, then open it again to attach the file.</p>}
      <label className="text-xs sm:col-span-4">Description<Textarea className="mt-1" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></label>
      <div className="flex gap-2 sm:col-span-4">
        <Button size="sm" onClick={save}>{p ? "Save product" : "Add product"}</Button>
        <Button size="sm" variant="ghost" onClick={() => onDone("")}>Close</Button>
        {err && <span className="text-sm text-destructive">{err}</span>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- settings
export function StoreSettings({ floor, defaults }: { floor: Floor; defaults: Array<{ key: string; value: number; description: string }> }) {
  const router = useRouter()
  const s = floor.store
  const [f, setF] = useState({ name: s.name, tagline: s.tagline ?? "", about: s.about ?? "", address: s.address ?? "", city: s.city ?? "", region: s.region ?? "",
    country: s.country ?? "US", timezone: s.timezone, phone: s.phone ?? "", website: s.website ?? "", logo_url: s.logo_url ?? "", is_public: s.is_public })
  const [hours, setHours] = useState(DAYS.map((_, d) => s.hours.find((h) => h.day === d) ?? null))
  const [settings, setSettings] = useState<Record<string, number>>(s.settings)
  const [note, setNote] = useState<string | null>(null)
  const [roomName, setRoomName] = useState(""); const [roomW, setRoomW] = useState(40); const [roomH, setRoomH] = useState(24)
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  async function save() {
    const r = await call("store_update", { p_store: s.id, p_patch: { ...f, hours: hours.map((h, day) => h ? { ...h, day } : null).filter(Boolean), settings } })
    setNote(r.ok ? "Saved." : reasonText(r.reason)); router.refresh()
  }
  async function room(id: string | null, name: string, w: number, h: number, remove = false) {
    const r = await call("store_room_set", { p_store: s.id, p_room: id, p_name: name, p_width: w, p_height: h, p_floor: null, p_remove: remove })
    setNote(r.ok ? (remove ? "Room removed." : "Room saved.") : reasonText(r.reason)); setRoomName(""); router.refresh()
  }
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [s.timezone]
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">Store profile</CardTitle></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
          {(["name", "tagline", "address", "city", "region", "country", "phone", "website", "logo_url"] as const).map((k) => (
            <label key={k} className="text-xs capitalize">{k.replace("_url", " link")}<Input className="mt-1" value={String(f[k])} onChange={(e) => set(k, e.target.value)} /></label>
          ))}
          <label className="text-xs">Time zone
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.timezone} onChange={(e) => set("timezone", e.target.value)}>
              {zones.map((z) => <option key={z} value={z}>{z}</option>)}
            </select></label>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.is_public} onChange={(e) => set("is_public", e.target.checked)} /> Listed publicly (on /stores and bookable)</label>
          <label className="text-xs sm:col-span-3">About<Textarea className="mt-1" rows={3} value={f.about} onChange={(e) => set("about", e.target.value)} /></label>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Opening hours</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {DAYS.map((d, i) => (
            <div key={d} className="flex items-center gap-2">
              <span className="w-24">{d}</span>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!hours[i]} onChange={(e) => setHours((h) => h.map((x, j) => j === i ? (e.target.checked ? { day: i, open: "12:00", close: "22:00" } : null) : x))} /> Open</label>
              {hours[i] && <>
                <Input type="time" className="h-8 w-28" value={hours[i]!.open} onChange={(e) => setHours((h) => h.map((x, j) => j === i && x ? { ...x, open: e.target.value } : x))} />
                <span>to</span>
                <Input type="time" className="h-8 w-28" value={hours[i]!.close} onChange={(e) => setHours((h) => h.map((x, j) => j === i && x ? { ...x, close: e.target.value } : x))} />
              </>}
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Booking and pickup rules</CardTitle><CardDescription>Clear a box to go back to the MAJH default.</CardDescription></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
          {defaults.map((d) => (
            <label key={d.key} className="text-xs">{d.description} (now {d.value})
              <Input type="number" min={0} className="mt-1" value={settings[d.key] ?? ""} onChange={(e) => setSettings((x) => ({ ...x, [d.key]: e.target.value === "" ? (null as unknown as number) : Number(e.target.value) }))} /></label>
          ))}
        </CardContent>
      </Card>
      <Button onClick={save}>Save settings</Button>
      <Card>
        <CardHeader><CardTitle className="text-base">Rooms and floors</CardTitle><CardDescription>Sizes in feet. Each room gets its own floor plan.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {floor.rooms.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2"><span className="flex-1">{r.name} · {r.width} × {r.height} ft</span>
              {floor.rooms.length > 1 && <button className="text-xs text-destructive underline" onClick={() => { if (confirm(`Remove ${r.name}? Its furniture and units stay, unplaced.`)) void room(r.id, r.name, r.width, r.height, true) }}>Remove</button>}</div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Input className="w-48" value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="New room, e.g. Back room" />
            <Input type="number" className="w-20" value={roomW} onChange={(e) => setRoomW(Number(e.target.value))} /><span className="self-center">×</span>
            <Input type="number" className="w-20" value={roomH} onChange={(e) => setRoomH(Number(e.target.value))} />
            <Button variant="outline" disabled={!roomName.trim()} onClick={() => room(null, roomName.trim(), roomW, roomH)}>Add room</Button>
          </div>
        </CardContent>
      </Card>
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- widget
type WidgetInfo = { ok: boolean; reason?: string; key: string; origins: string[]; guardians: string[]; available: Array<{ key: string; name: string; title: string }> }

export function StoreWidget({ floor, siteUrl }: { floor: Floor; siteUrl: string }) {
  const [w, setW] = useState<WidgetInfo | null>(null)
  const [origins, setOrigins] = useState("")
  const [gs, setGs] = useState<string[]>([])
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = (await call("store_widget_info", { p_store: floor.store.id })) as unknown as WidgetInfo
    setW(r)
    if (r.ok) { setOrigins(r.origins.filter((o) => !/majhevents\.com$/.test(o)).join("\n")); setGs(r.guardians) }
  }, [floor.store.id])
  useEffect(() => { void load() }, [load])
  async function save() {
    const list = origins.split(/[\s,]+/).map((o) => o.trim().replace(/\/+$/, "").toLowerCase()).filter(Boolean)
    const r = await call("store_widget_set", { p_store: floor.store.id, p_origins: list, p_guardians: gs })
    setNote(r.ok ? "Saved. The widget works on those websites now." : reasonText(r.reason)); void load()
  }
  if (!w) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (!w.ok) return <p className="text-sm">{reasonText(w.reason)}</p>
  const snippet = `<script src="${siteUrl}/widget/majh-store.js" data-key="${w.key}" data-store="${floor.store.slug}" async></script>`
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">The Tigress on your website</CardTitle>
          <CardDescription>One line on your own site adds a button that opens your store's events, live tables, booking, stock and the Guardians, run by MAJH and kept up to date.</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="font-medium">1. Your website addresses (one per line, https only)</p>
          <Textarea rows={3} value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder={"https://www.yourstore.com\nhttps://yourstore.com"} />
          <p className="font-medium">2. Which Guardians answer there</p>
          <div className="flex flex-wrap gap-3">
            {w.available.map((g) => (
              <label key={g.key} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={gs.includes(g.key)} onChange={(e) => setGs((x) => e.target.checked ? [...x, g.key] : x.filter((k) => k !== g.key))} /> {g.name} · {g.title}</label>
            ))}
          </div>
          <Button onClick={save}>Save</Button>
          <p className="font-medium">3. Paste this before &lt;/body&gt; on your site</p>
          <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">{snippet}</pre>
          <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(snippet); setNote("Copied.") }}>Copy</Button>
          <p className="text-xs text-muted-foreground">Key: {w.key}. It's public by design; it only works on the addresses above. Anything that changes an account still asks the person to sign in on MAJH.</p>
          <Button asChild size="sm" variant="ghost"><a href={`/embed/store/${floor.store.slug}?key=${w.key}&host=${encodeURIComponent(siteUrl)}`} target="_blank" rel="noreferrer">Preview the widget</a></Button>
        </CardContent>
      </Card>
      {note && <p className="text-sm">{note}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- create
export function CreateStoreForm() {
  const router = useRouter()
  const [name, setName] = useState(""); const [slug, setSlug] = useState(""); const [touched, setTouched] = useState(false)
  const [tables, setTables] = useState(32); const [stations, setStations] = useState(16)
  const [tz, setTz] = useState(typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "America/New_York")
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const autoSlug = (n: string) => n.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50)
  async function create() {
    setBusy(true); setErr(null)
    const r = await call("store_create", { p_name: name, p_slug: slug, p_timezone: tz, p_tables: tables, p_stations: stations, p_tenant: null })
    setBusy(false)
    if (!r.ok) { setErr(reasonText(r.reason)); return }
    router.push(`/dashboard/store/${r.store}?tab=floor`)
  }
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Open a store on MAJH</CardTitle>
        <CardDescription>You get a floor with numbered match tables (two players each, two per six-foot table) and lettered gaming stations, a front desk, three named layouts, and a public store page. Change anything afterwards.</CardDescription></CardHeader>
      <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
        <label className="text-xs">Store name<Input className="mt-1" value={name} onChange={(e) => { setName(e.target.value); if (!touched) setSlug(autoSlug(e.target.value)) }} placeholder="e.g. Dragon's Lair Games" /></label>
        <label className="text-xs">Web address: majhevents.com/stores/<Input className="mt-1" value={slug} onChange={(e) => { setTouched(true); setSlug(autoSlug(e.target.value)) }} /></label>
        <label className="text-xs">Match tables (Table 01, 02…)<Input type="number" min={0} max={200} className="mt-1" value={tables} onChange={(e) => setTables(Number(e.target.value) || 0)} /></label>
        <label className="text-xs">Gaming stations (A, B, C…)<Input type="number" min={0} max={200} className="mt-1" value={stations} onChange={(e) => setStations(Number(e.target.value) || 0)} /></label>
        <label className="text-xs">Time zone<Input className="mt-1" value={tz} onChange={(e) => setTz(e.target.value)} /></label>
        <div className="flex items-end"><Button disabled={busy || !name.trim() || !slug} onClick={create}>Create the store</Button></div>
        {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- online orders, checkout setup, money (migration 202)
type Order = { id: string; number: string; status: string; method: string; who: string; subtotal_cents: number; tax_cents: number; total_cents: number
  fee_cents: number | null; net_cents: number | null; paid_at: string | null; collected_at: string | null; refunded_at: string | null; refund_reason: string | null
  oversold: boolean; live: boolean | null; created_at: string; paid_out: boolean; items: Array<{ name: string; sku: string; qty: number; line_cents: number }> }

function StoreOrders({ floor, onChange }: { floor: Floor; onChange: () => void }) {
  const tz = floor.store.timezone
  const [d, setD] = useState<{ ok: boolean; manager: boolean; orders: Order[] } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => { setD((await call("store_orders_list", { p_store: floor.store.id, p_status: null })) as never) }, [floor.store.id])
  useEffect(() => { void load() }, [load])
  async function collect(o: Order) {
    setBusy(true); const r = await call("store_order_collect", { p_order: o.id }); setBusy(false)
    setNote(r.ok ? `${o.number} collected.` : reasonText(r.reason)); void load()
  }
  async function refund(o: Order) {
    const reason = prompt(`Refund ${o.number} (${money(o.total_cents)}) to the customer's ${o.method === "wallet" ? "MAJH wallet" : "card"}? Why?`)
    if (!reason) return
    setBusy(true)
    const r = await fetch(`/api/stores/orders/${o.id}/refund`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) })
    const j = await r.json().catch(() => ({})) as { ok?: boolean; reason?: string }
    setBusy(false); setNote(j.ok ? `${o.number} refunded.${o.collected_at ? " Anything handed over is back on the shelf count." : ""}` : reasonText(j.reason)); void load(); onChange()
  }
  if (!d?.ok) return null
  const open = d.orders.filter((o) => o.status === "paid")
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Online orders {open.length > 0 && <Badge className="ml-1">{open.length} to pick up</Badge>}</CardTitle>
        <CardDescription>Paid by card or MAJH wallet. Hand the items over and press Collected.</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {d.orders.length === 0 && <p className="text-muted-foreground">No online orders yet.</p>}
        {d.orders.slice(0, 40).map((o) => (
          <div key={o.id} className="rounded border p-2">
            <div className="flex flex-wrap items-center gap-2">
              <b className="font-mono">{o.number}</b><span>{o.who}</span>
              <Badge variant={o.status === "paid" ? "default" : "secondary"}>{o.status === "paid" ? "paid, to pick up" : o.status}</Badge>
              <Badge variant="outline">{o.method}</Badge>{o.live === false && <Badge variant="outline">test</Badge>}{o.oversold && <Badge variant="destructive">oversold</Badge>}
              <span className="ml-auto">{money(o.total_cents)}</span>
            </div>
            <p className="text-muted-foreground">{o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} · {inZone(o.paid_at ?? o.created_at, tz)}
              {d.manager && o.fee_cents != null ? ` · tax ${money(o.tax_cents)} · MAJH fee ${money(o.fee_cents)} · yours ${money(o.net_cents)}` : ""}{o.paid_out ? " · paid out" : ""}{o.refund_reason ? ` · ${o.refund_reason}` : ""}</p>
            <div className="mt-1 flex gap-2">
              {o.status === "paid" && <Button size="sm" disabled={busy} onClick={() => collect(o)}>Collected</Button>}
              {d.manager && ["paid", "collected"].includes(o.status) && !o.paid_out && <Button size="sm" variant="ghost" disabled={busy} onClick={() => refund(o)}>Refund</Button>}
            </div>
          </div>
        ))}
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}

type Setup = { ok: boolean; reason?: string; store: { tenant: string | null; tax_jurisdiction: string | null; checkout_enabled: boolean }
  business: { id: string; name: string; platform_tenant: string } | null; business_fixed: boolean
  my_businesses: Array<{ platform_tenant: string; name: string }>; tax_places: Array<{ code: string; name: string }> }

function CheckoutSetup({ floor }: { floor: Floor }) {
  const router = useRouter()
  const [d, setD] = useState<Setup | null>(null)
  const [biz, setBiz] = useState(""); const [tax, setTax] = useState("")
  const [note, setNote] = useState<string | null>(null)
  // who takes cards for this store, from the provider layer (migration 229): 'square' for MAJH's own stores, null while none runs
  const [cardProvider, setCardProvider] = useState<string | null | undefined>(undefined)
  useEffect(() => { void createClient().rpc("store_card_provider", { p_store: floor.store.id }).then(({ data }) => setCardProvider((data as string | null) ?? null)) }, [floor.store.id])
  const load = useCallback(async () => {
    const r = (await call("store_checkout_setup", { p_store: floor.store.id })) as unknown as Setup
    setD(r); if (r.ok) { setBiz(r.business?.platform_tenant ?? ""); setTax(r.store.tax_jurisdiction ?? "") }
  }, [floor.store.id])
  useEffect(() => { void load() }, [load])
  async function saveBusiness() {
    const r = await call("store_set_business", { p_store: floor.store.id, p_platform_tenant: biz })
    setNote(r.ok ? "Business saved: sales will be recorded in its books." : reasonText(r.reason)); void load()
  }
  async function saveCheckout(enabled: boolean) {
    const r = await call("store_checkout_settings", { p_store: floor.store.id, p_tax_jurisdiction: tax || null, p_enabled: enabled })
    setNote(r.ok ? (enabled ? "Online checkout is on." : "Saved.") : reasonText(r.reason)); void load(); router.refresh()
  }
  if (!d?.ok) return null
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Online checkout {d.store.checkout_enabled ? <Badge className="ml-1">On</Badge> : <Badge variant="outline" className="ml-1">Off</Badge>}</CardTitle>
        <CardDescription>{cardProvider === undefined ? "Customers pay online and pick up at the counter or download." : cardProvider
          ? `Customers pay by card (through ${cardProvider === "square" ? "Square" : "Stripe"}) or from their MAJH wallet, then pick up at the counter or download.`
          : "Customers pay from their MAJH wallet and pick up at the counter (card payments aren't available for this store yet)."} Each sale is recorded in your business's own books: the sale, the sales tax you collected and file, and MAJH's fee.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
        <label className="text-xs">1. The business that sells (seller of record)
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={biz} disabled={d.business_fixed} onChange={(e) => setBiz(e.target.value)}>
            <option value="">Pick your business…</option>
            {d.my_businesses.map((b) => <option key={b.platform_tenant} value={b.platform_tenant}>{b.name}</option>)}
          </select>
          {d.business_fixed ? <span className="text-muted-foreground">Fixed: this store already has orders in {d.business?.name}'s books.</span>
            : <Button size="sm" className="mt-2" variant="outline" disabled={!biz || biz === d.business?.platform_tenant} onClick={saveBusiness}>Save business</Button>}
          {d.my_businesses.length === 0 && <span className="block text-muted-foreground">You aren't an owner or admin of a business on MAJH yet. Ask MAJH to set yours up.</span>}
        </label>
        <label className="text-xs">2. Where the store collects sales tax
          <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={tax} onChange={(e) => setTax(e.target.value)}>
            <option value="">Pick the city or county…</option>
            {d.tax_places.map((t) => <option key={t.code} value={t.code}>{t.name} ({t.code})</option>)}
          </select>
          <span className="text-muted-foreground">Rates come from MAJH's tax table with their sources; fixed once orders have been taxed there.</span>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          {!d.store.checkout_enabled
            ? <Button disabled={!d.business || !tax} onClick={() => saveCheckout(true)}>Turn on online checkout</Button>
            : <><Button variant="outline" onClick={() => saveCheckout(true)}>Save tax place</Button><Button variant="ghost" onClick={() => saveCheckout(false)}>Turn off</Button></>}
        </div>
        {note && <p className="sm:col-span-2">{note}</p>}
      </CardContent>
    </Card>
  )
}

type Money = { ok: boolean; reason?: string; business: { name: string } | null; fee_bps: number; sold_cents: number; tax_cents: number; fee_cents: number
  net_cents: number; direct_cents: number; paid_out_cents: number; held_cents: number; test_orders: number; payouts: Array<{ id: string; amount_cents: number; method: string; reference: string | null; paid_at: string }> }

function StoreMoney({ floor, platformAdmin }: { floor: Floor; platformAdmin: boolean }) {
  const [m, setM] = useState<Money | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [amt, setAmt] = useState(""); const [method, setMethod] = useState("bank_transfer"); const [ref, setRef] = useState("")
  const load = useCallback(async () => { setM((await call("store_money", { p_store: floor.store.id })) as unknown as Money) }, [floor.store.id])
  useEffect(() => { void load() }, [load])
  async function payout() {
    const r = await call("store_payout_record", { p_store: floor.store.id, p_amount_cents: Math.round(Number(amt) * 100), p_method: method, p_reference: ref, p_note: null })
    setNote(r.ok ? "Payout recorded in both sets of books." : reasonText(r.reason)); setAmt(""); setRef(""); void load()
  }
  if (!m?.ok || (!m.sold_cents && !m.payouts.length && !platformAdmin)) return null
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Money from online orders</CardTitle>
        <CardDescription>{m.business?.name ?? "No business yet"} · MAJH fee {(m.fee_bps / 100).toFixed(2)}% of the pre-tax price{m.test_orders ? ` · ${m.test_orders} test order(s) not counted` : ""}</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[["Sales", m.sold_cents], ["Sales tax collected", m.tax_cents], ["MAJH fees", m.fee_cents], ["Paid out", m.paid_out_cents], ["Held for you now", m.held_cents]].map(([l, v]) => (
            <div key={String(l)} className="rounded border p-2"><p className="text-lg font-semibold">{money(Number(v))}</p><p className="text-xs text-muted-foreground">{l}</p></div>
          ))}
        </div>
        {m.direct_cents > 0 && <p className="text-xs">{money(m.direct_cents)} of that was paid straight into your own Stripe account (after MAJH's fee); Stripe pays it out to you.</p>}
        <p className="text-xs text-muted-foreground">Sales tax is yours to file and pay to the tax authority; it's in your books as Sales Tax Payable.</p>
        {m.payouts.length > 0 && <div>{m.payouts.map((p) => <p key={p.id} className="text-xs">{new Date(p.paid_at).toLocaleDateString()} · {money(p.amount_cents)} · {p.method.replace("_", " ")} · {p.reference}</p>)}</div>}
        {platformAdmin && m.held_cents > 0 && (
          <div className="flex flex-wrap items-end gap-2 rounded border border-dashed p-2">
            <span className="text-xs font-medium">MAJH finance: record a payout (whole orders, oldest first)</span>
            <Input className="h-8 w-28" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ""))} placeholder={(m.held_cents / 100).toFixed(2)} />
            <select aria-label="Method" className="h-8 rounded-md border bg-background px-2 text-xs" value={method} onChange={(e) => setMethod(e.target.value)}>
              {["bank_transfer", "stripe_connect", "check", "other"].map((x) => <option key={x} value={x}>{x.replace("_", " ")}</option>)}
            </select>
            <Input className="h-8 w-40" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Transfer reference" />
            <Button size="sm" disabled={!amt || ref.trim().length < 3} onClick={payout}>Record payout</Button>
          </div>
        )}
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}

/* The file a digital product delivers (migration 228): uploaded from the browser straight to MAJH's private storage with a
   15-minute link from /api/stores/products/<id>/file, then checked and recorded. Buyers download it from My store visits. */
/* Limited edition (migration 235): how many can ever be sold. Every sale counts, downloaded or not; it can't go below what is sold. */
function EditionSize({ productId, size, sold }: { productId: string; size: number | null; sold: number }) {
  const [v, setV] = useState(size ? String(size) : "")
  const [note, setNote] = useState<string | null>(null)
  async function save() {
    const n = v.trim() === "" ? null : Math.trunc(Number(v))
    const { data } = await createClient().rpc("store_product_edition_set", { p_product: productId, p_size: n })
    const r = data as { ok: boolean; reason?: string; sold?: number; left?: number | null } | null
    setNote(r?.ok ? (n ? `Limited to ${n}: ${r.left ?? 0} left to sell.` : "Unlimited copies.")
      : r?.reason === "below_sold" ? `${r.sold} are already sold or in checkout; the edition can't be smaller than that.` : reasonText(r?.reason))
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs sm:col-span-3">
      <span>Edition size</span>
      <Input className="h-8 w-24" inputMode="numeric" value={v} placeholder="unlimited" onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} aria-label="Edition size" />
      <Button size="sm" variant="outline" onClick={save}>Save</Button>
      <span className="text-muted-foreground">{sold} sold so far. Leave empty for unlimited; every sale counts, downloaded or not.</span>
      {note && <span>{note}</span>}
    </div>
  )
}

function DigitalFile({ productId, fileName, fileBytes }: { productId: string; fileName: string | null; fileBytes: number | null }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [current, setCurrent] = useState<{ name: string | null; bytes: number | null }>({ name: fileName, bytes: fileBytes })
  async function upload(file: File) {
    setBusy(true); setNote("Uploading...")
    try {
      const post = (body: unknown) => fetch(`/api/stores/products/${productId}/file`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then((r) => r.json() as Promise<{ ok: boolean; reason?: string; url?: string; key?: string; name?: string; type?: string; max_bytes?: number }>)
      const start = await post({ action: "start", name: file.name, bytes: file.size, type: file.type })
      if (!start.ok || !start.url) {
        setNote(start.reason === "file_too_big" ? `That file is too big (the limit is ${Math.round((start.max_bytes ?? 0) / 1048576)} MB).` : reasonText(start.reason)); return
      }
      const put = await fetch(start.url, { method: "PUT", body: file, headers: { "Content-Type": start.type ?? "application/octet-stream" } }).catch(() => null)
      if (!put || !put.ok) { setNote("The upload was blocked by storage. A MAJH platform admin needs to allow uploads once (Help: Selling digital downloads)."); return }
      const done = await post({ action: "finish", key: start.key, name: start.name, bytes: file.size, type: start.type })
      if (!done.ok) { setNote(reasonText(done.reason)); return }
      setCurrent({ name: start.name ?? file.name, bytes: file.size }); setNote("File attached. Buyers get it right after they pay.")
    } finally { setBusy(false) }
  }
  return (
    <div className="text-xs sm:col-span-3">
      <p>File buyers download: {current.name ? `${current.name} (${Math.max(1, Math.round((current.bytes ?? 0) / 1024))} KB)` : <span className="text-destructive">none yet; the product can't be bought until one is attached</span>}</p>
      <input type="file" className="mt-1 text-xs" disabled={busy} onChange={(e) => { const fl = e.target.files?.[0]; if (fl) void upload(fl); e.target.value = "" }} />
      {note && <p className="mt-1">{note}</p>}
    </div>
  )
}
