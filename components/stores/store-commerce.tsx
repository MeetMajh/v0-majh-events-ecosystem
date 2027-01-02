"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { parseCsv } from "@/lib/csv"
import { money, reasonText } from "@/lib/stores"

/*
  The marketplace back office (migrations 219-221):
  - ProductImport: upload the CSV the store's point of sale exports; preview (store_product_import, commit false), then import.
  - StorePayments: connect the business's own Stripe account (/api/stores/payments), so card orders are paid into it.
  - StoreSync: tell MAJH which point-of-sale system the store uses (store_integration_request); live sync comes when switched on.
*/
type Res = { ok: boolean; reason?: string; [k: string]: unknown }
async function call(fn: string, args: Record<string, unknown>): Promise<Res> {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, reason: error.message }
  return (data as Res) ?? { ok: false }
}

// ---------------------------------------------------------------- spreadsheet import
type ImportResult = { ok: boolean; reason?: string; committed: boolean; mapping: Record<string, string>; unmapped: string[]
  counts: { rows: number; create: number; update: number; stock_moves: number; blank: number; problems: number }
  problems: Array<{ row: number; sku: string | null; name: string | null; reason: string }>
  sample: Array<{ row: number; action: string | null; sku: string | null; name: string | null; category: string | null; condition: string | null; variant: string | null; price_cents: number | null; qty: number | null; problem: string | null; generated_sku?: boolean }>
  headers?: string[] }
type History = { ok: boolean; runs: Array<{ id: string; file: string | null; rows: number; created: number; updated: number; stock_moves: number; failed: number; at: string; by: string }>
  columns: Array<{ field: string; aliases: string[]; description: string }>; categories: Array<{ key: string; label: string }> }

const FIELD_LABEL: Record<string, string> = { sku: "SKU", barcode: "Barcode", name: "Name", variant: "Variant", category: "Category", subcategory: "Set / type",
  brand: "Brand", description: "Description", condition: "Condition", price: "Price", cost: "Cost", quantity: "Count", image_url: "Image",
  storage_location: "Location", supplier: "Supplier", preorder: "Preorder", release_date: "Release date", reorder_at: "Reorder at", tax_category: "Tax category" }

export function ProductImport({ storeId, onDone }: { storeId: string; onDone: () => void }) {
  const [hist, setHist] = useState<History | null>(null)
  const [file, setFile] = useState<{ name: string; rows: Record<string, string>[] } | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [cat, setCat] = useState("")
  const [qtyMode, setQtyMode] = useState("set")
  const [update, setUpdate] = useState(true)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const loadHist = useCallback(async () => { setHist((await call("store_import_history", { p_store: storeId })) as unknown as History) }, [storeId])
  useEffect(() => { void loadHist() }, [loadHist])

  const options = { default_category: cat || null, quantity_mode: qtyMode, update_existing: update }
  async function run(commit: boolean, rows = file?.rows, name = file?.name) {
    if (!rows) return
    setBusy(true); setNote(null)
    const r = (await call("store_product_import", { p_store: storeId, p_rows: rows, p_commit: commit, p_options: options, p_file: name ?? null })) as unknown as ImportResult
    setBusy(false)
    if (!r.ok) { setPreview(null); setNote(reasonText(r.reason)); return }
    if (commit) {
      setNote(`Imported: ${r.counts.create} new, ${r.counts.update} updated, ${r.counts.stock_moves} shelf count${r.counts.stock_moves === 1 ? "" : "s"} set${r.counts.problems ? `, ${r.counts.problems} row(s) left out (listed below)` : ""}.`)
      setPreview(r.counts.problems ? r : null); if (!r.counts.problems) { setFile(null); if (input.current) input.current.value = "" }
      void loadHist(); onDone()
    } else setPreview(r)
  }
  async function pick(f: File | undefined) {
    if (!f) return
    if (f.size > 8 * 1024 * 1024) { setNote("That file is over 8 MB. Export fewer columns or split it."); return }
    const { rows } = parseCsv(await f.text())
    if (!rows.length) { setNote(reasonText("empty_file")); return }
    setFile({ name: f.name, rows }); setPreview(null)
    await run(false, rows, f.name)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import products from a spreadsheet</CardTitle>
        <CardDescription>Upload the CSV your point of sale or shop exports (Shopify, Square, Etsy, TCGplayer, BinderPOS or your own sheet). Rows are matched to your products by SKU: new ones are added, existing ones updated, and the count column sets the shelf count. A product with no SKU gets one made from its name, the same every time, so a fresh export updates the same products. You see a preview before anything changes. From Etsy: Shop Manager → Settings → Options → Download Data → Download CSV.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">File (.csv)
            <Input ref={input} type="file" accept=".csv,text/csv,.tsv,text/tab-separated-values" className="mt-1 h-9 w-64" onChange={(e) => void pick(e.target.files?.[0])} />
          </label>
          <label className="text-xs">Category for rows without one
            <select className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">None (flag them)</option>
              {(hist?.categories ?? []).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <label className="text-xs">Count column
            <select className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm" value={qtyMode} onChange={(e) => setQtyMode(e.target.value)}>
              <option value="set">Sets the shelf count</option>
              <option value="add">Adds to it (a delivery)</option>
              <option value="ignore">Leave counts alone</option>
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} /> Update products I already have</label>
          {file && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(false)}>Preview again</Button>}
        </div>

        {preview && (
          <div className="space-y-2 rounded border p-3">
            <p><b>{file?.name}</b>: {preview.counts.rows} rows · <b>{preview.counts.create}</b> new · <b>{preview.counts.update}</b> to update · {preview.counts.problems} with problems{preview.counts.blank ? ` · ${preview.counts.blank} empty rows skipped` : ""}</p>
            <p className="text-xs text-muted-foreground">Columns read: {Object.entries(preview.mapping).map(([f, h]) => `${FIELD_LABEL[f] ?? f} ← “${h}”`).join(" · ")}
              {preview.unmapped.length > 0 && <> · Not used: {preview.unmapped.join(", ")}</>}</p>
            {preview.problems.length > 0 && (
              <div className="max-h-40 overflow-auto rounded bg-amber-500/10 p-2 text-xs">
                {preview.problems.map((p) => <p key={p.row}>Row {p.row}{p.sku ? ` (${p.sku})` : ""}{p.name ? ` ${p.name}` : ""}: {p.reason}</p>)}
              </div>
            )}
            {!preview.committed && preview.sample.length > 0 && (
              <div className="max-h-56 overflow-auto text-xs">
                <table className="w-full">
                  <thead><tr className="text-left text-muted-foreground"><th>Row</th><th></th><th>SKU</th><th>Name</th><th>Category</th><th>Price</th><th>Count</th></tr></thead>
                  <tbody>{preview.sample.map((r) => (
                    <tr key={r.row} className={r.problem ? "text-destructive" : ""}>
                      <td>{r.row}</td><td>{r.action === "create" ? "New" : r.action === "update" ? "Update" : r.action === "skip" ? "Skip" : "Problem"}</td>
                      <td className="font-mono">{r.sku}{r.generated_sku ? <span className="ml-1 font-sans text-muted-foreground">(made from name)</span> : null}</td><td>{r.name}{r.variant ? ` · ${r.variant}` : ""}{r.condition ? ` · ${r.condition.replace(/_/g, " ")}` : ""}</td>
                      <td>{r.category ?? ""}</td><td>{r.price_cents != null ? money(r.price_cents) : ""}</td><td>{r.qty ?? ""}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
            {!preview.committed && (
              <Button disabled={busy || preview.counts.create + preview.counts.update === 0} onClick={() => run(true)}>
                Import {preview.counts.create + preview.counts.update} product{preview.counts.create + preview.counts.update === 1 ? "" : "s"}{preview.counts.problems ? ` (leave out ${preview.counts.problems})` : ""}
              </Button>
            )}
          </div>
        )}
        {note && <p>{note}</p>}
        {hist?.ok && hist.runs.length > 0 && (
          <div className="text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Past imports</p>
            {hist.runs.slice(0, 5).map((r) => <p key={r.id}>{new Date(r.at).toLocaleString()} · {r.file ?? "file"} · {r.created} new, {r.updated} updated, {r.stock_moves} counts{r.failed ? `, ${r.failed} left out` : ""} · {r.by}</p>)}
          </div>
        )}
        {hist?.ok && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Which column names are understood</summary>
            <ul className="mt-1 space-y-0.5">{hist.columns.map((c) => <li key={c.field}><b>{FIELD_LABEL[c.field] ?? c.field}</b>: {c.aliases.map((a) => a.replace(/\*$/, "…")).join(", ")}. {c.description}.</li>)}</ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- payments into the store's own Stripe account
type Pay = { ok: boolean; reason?: string; business: { id: string; name: string } | null; home: boolean; can_connect: boolean; running: boolean; fee_bps: number
  account: { ending: string; status: "pending" | "active" | "restricted" | "disabled"; charges_enabled: boolean; payouts_enabled: boolean; details_submitted: boolean; due: string[]; updated_at: string } | null }

export function StorePayments({ storeId }: { storeId: string }) {
  const params = useSearchParams()
  const router = useRouter()
  const [p, setP] = useState<Pay | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => { setP((await call("store_payments_setup", { p_store: storeId })) as unknown as Pay) }, [storeId])
  const post = useCallback(async (action: "connect" | "refresh") => {
    setBusy(true); setNote(null)
    const res = await fetch("/api/stores/payments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId, action }) })
    const r = await res.json().catch(() => ({ ok: false })) as { ok: boolean; reason?: string; url?: string }
    setBusy(false)
    if (r.ok && r.url) { window.location.href = r.url; return }
    if (!r.ok) setNote(reasonText(r.reason)); else setNote("Status updated from Stripe.")
    void load()
  }, [storeId, load])
  useEffect(() => { void load() }, [load])
  // back from Stripe's onboarding: read the account's status once
  const returned = params.get("payments")
  useEffect(() => {
    if (returned === "returned") { void post("refresh"); router.replace(`/dashboard/store/${storeId}?tab=retail`) }
    if (returned === "retry") { void post("connect") }
  }, [returned, post, router, storeId])

  if (!p?.ok) return null
  if (p.home) return null
  // Migration 223: Stripe closed MAJH's account. Migration 253: stores connect their own Square account instead.
  if (!p.running) return <StoreSquarePayments storeId={storeId} fallback={
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Card payments <Badge variant="outline" className="ml-1">Paused</Badge></CardTitle>
        <CardDescription>
          Card payments are paused on MAJH while we move to a new payment provider. Your store still sells: customers pay from their MAJH
          wallet online, or place a pickup hold and pay at your counter with your own till or card reader. Card payments into your own
          Square account open here once MAJH switches them on.
        </CardDescription>
      </CardHeader>
    </Card>
  } />
  const a = p.account
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Card payments into your own Stripe account {a?.status === "active" ? <Badge className="ml-1">Connected</Badge> : a ? <Badge variant="outline" className="ml-1">Setup not finished</Badge> : <Badge variant="outline" className="ml-1">Not connected</Badge>}</CardTitle>
        <CardDescription>
          Connect {p.business?.name ?? "the selling business"}'s Stripe account and card orders are paid straight into it: you are the seller, Stripe pays you out on your own schedule, and refunds and disputes are handled in your Stripe dashboard. MAJH takes its {(p.fee_bps / 100).toFixed(2)}% fee from each sale automatically; nothing is held by MAJH. Until you connect, card orders are paid to MAJH and paid out to you.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!p.running && <p className="text-muted-foreground">Connecting stores is switched off on MAJH right now.</p>}
        {a && (
          <p>Stripe account ending {a.ending} · {a.charges_enabled ? "taking card payments" : "can't take payments yet"} · {a.payouts_enabled ? "payouts on" : "payouts not on yet"}
            {a.due.length > 0 && <span className="text-muted-foreground"> · Stripe still needs {a.due.length} detail{a.due.length === 1 ? "" : "s"} from you</span>}</p>
        )}
        {!p.business ? (
          <p className="text-muted-foreground">First pick the business that sells (Online checkout, step 1). Then its owner or admin can connect that business's Stripe account here.</p>
        ) : p.can_connect ? (
          <div className="flex flex-wrap gap-2">
            {(!a || a.status !== "active") && p.running && (
              <Button disabled={busy} onClick={() => post("connect")}>{a ? "Finish setting up with Stripe" : "Connect a Stripe account"}</Button>
            )}
            {a && <Button variant="outline" disabled={busy} onClick={() => post("refresh")}>Check status with Stripe</Button>}
            {a && <Button asChild variant="ghost"><a href="https://dashboard.stripe.com" target="_blank" rel="noreferrer">Open your Stripe dashboard</a></Button>}
          </div>
        ) : (
          <p className="text-muted-foreground">Only a store owner who is also an admin of {p.business?.name ?? "the store's business"} can connect its Stripe account.</p>
        )}
        <p className="text-xs text-muted-foreground">You'll fill in your business and bank details on Stripe's own pages. MAJH never sees them.</p>
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- point-of-sale sync
type Sync = { ok: boolean; reason?: string; providers: Array<{ key: string; name: string; docs: string | null; running: boolean
  integration: { status: string; shop: string | null; note: string | null; last_sync_at: string | null; last_error: string | null; linked: number } | null }> }

export function StoreSync({ storeId }: { storeId: string }) {
  const [s, setS] = useState<Sync | null>(null)
  const [shop, setShop] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => { setS((await call("store_integrations_list", { p_store: storeId })) as unknown as Sync) }, [storeId])
  useEffect(() => { void load() }, [load])
  async function request(provider: string) {
    const r = await call("store_integration_request", { p_store: storeId, p_provider: provider, p_shop: shop[provider] ?? null, p_note: null })
    setNote(r.ok ? (r.running ? "Saved." : "Saved. MAJH will connect it as soon as live sync for this system is switched on; until then, use the spreadsheet import.") : reasonText(r.reason)); void load()
  }
  async function withdraw(provider: string) {
    const r = await call("store_integration_withdraw", { p_store: storeId, p_provider: provider })
    setNote(r.ok ? "Removed." : reasonText(r.reason)); void load()
  }
  if (!s?.ok) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Keep stock in step with your point of sale</CardTitle>
        <CardDescription>Your own system stays in charge: a sale or recount there updates your MAJH shelf, and an online sale here lowers the count there. Tell us which one you use; until live sync is on, the spreadsheet import keeps you up to date.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {s.providers.filter((p) => !(p.key === "shopify" && p.running)).map((p) => {
          const i = p.integration
          const active = i && i.status !== "disconnected"
          return (
            <div key={p.key} className="flex flex-wrap items-center gap-2 rounded border p-2">
              <span className="min-w-0 flex-1"><b>{p.name}</b>{" "}
                <span className="text-muted-foreground">{!active ? (p.running ? "available" : "coming soon") : i!.status === "requested" ? `you use this${i!.shop ? ` (${i!.shop})` : ""}; connecting when live sync opens` : `${i!.status}${i!.linked ? ` · ${i!.linked} products linked` : ""}`}</span>
                {i?.last_error && <span className="block text-xs text-destructive">{i.last_error}</span>}</span>
              {!active && <Input className="h-8 w-56" placeholder={p.key === "shopify" ? "your-shop.myshopify.com" : "Business name in Square"} value={shop[p.key] ?? ""} onChange={(e) => setShop({ ...shop, [p.key]: e.target.value })} />}
              {!active ? <Button size="sm" variant="outline" onClick={() => request(p.key)}>We use this</Button>
                : <Button size="sm" variant="ghost" onClick={() => withdraw(p.key)}>Remove</Button>}
            </div>
          )
        })}
        {note && <p>{note}</p>}
      </CardContent>
    </Card>
  )
}


// ---------------------------------------------------------------- a store's own Shopify shop, read by MAJH (migration 264)
type ShopifyStatus = { ok: boolean; running: boolean; can_connect: boolean; manager: boolean; status: string | null; shop: string | null
  last_sync_at: string | null; last_error: string | null; connected_at: string | null; refresh_expires_at: string | null
  recent: Array<{ at: string; kind: string; outcome: string; detail: string | null }> }
const SHOPIFY_OUTCOME: Record<string, string> = {
  connected: "Shopify is connected. MAJH is reading your products, customers and orders now; it takes a minute or two.",
  missing_scopes: "Shopify connected, but without every permission MAJH asked for, so some things can't be read. Connect again and approve all of them.",
  cancelled: "Nothing was connected.", bad_signature: "That answer didn't come from Shopify, so it was ignored. Try again.",
  expired_or_used: "That connection link expired. Press Connect again.", shop_mismatch: "Shopify answered for a different shop than the one you typed.",
  shop_on_another_store: "That Shopify shop is already connected to another store on MAJH.", bad_shop: "Type your shop's name, e.g. your-shop or your-shop.myshopify.com.",
  switched_off: "Connecting Shopify is switched off on MAJH right now.", not_allowed: "Only the store's owner, who must also run the business, can connect it.",
  name_the_business_first: "First pick the business that sells (Online checkout, step 1).", not_configured: "MAJH's Shopify app isn't set up yet.",
  shopify_error: "Shopify didn't answer. Try again in a minute.",
}

export function StoreShopify({ storeId }: { storeId: string }) {
  const params = useSearchParams()
  const [s, setS] = useState<ShopifyStatus | null>(null)
  const [shop, setShop] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => setS((await call("store_shopify_status", { p_store: storeId })) as unknown as ShopifyStatus), [storeId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const o = params.get("shopify"); if (o) setNote(SHOPIFY_OUTCOME[o] ?? "Shopify didn't connect. Try again.") }, [params])
  if (!s?.ok || !s.running) return null
  const post = async (action: "sync" | "disconnect") => {
    if (action === "disconnect" && !confirm("Disconnect Shopify? MAJH stops reading your shop. What was already imported stays; to remove the app from Shopify too, uninstall it in your Shopify admin.")) return
    setBusy(action); setNote(null)
    const res = await fetch("/api/stores/shopify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId, action }) })
    const r = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; reason?: string; report?: { products: number; customers: number; orders: number; errors: string[] } }
    setBusy(null)
    if (action === "sync") setNote(r.ok && r.report ? `Read ${r.report.products} product variant(s), ${r.report.customers} customer(s) and ${r.report.orders} order(s)${r.report.errors.length ? `. ${r.report.errors.join(" ")}` : "."}`
      : r.reason === "just_synced" ? "It was read a moment ago; try again in a couple of minutes." : reasonText(r.reason))
    else setNote(r.ok ? "Shopify disconnected." : reasonText(r.reason))
    void load()
  }
  const connected = s.status === "connected"
  return (
    <Card id="shopify">
      <CardHeader>
        <CardTitle className="text-base">Your Shopify shop {connected ? <Badge className="ml-1">Connected</Badge> : s.status === "error" ? <Badge variant="destructive" className="ml-1">Needs you</Badge> : <Badge variant="outline" className="ml-1">Not connected</Badge>}</CardTitle>
        <CardDescription>
          Connect your Shopify shop (BinderPOS and other Shopify-based systems too) and MAJH reads it about every hour: your active products and stock onto
          this shelf, your customers into <Link href="/dashboard/data" className="underline">Bring your data</Link>, and your orders into your sales view. Shopify stays in charge:
          MAJH only reads, and a customer shows as a MAJH member only after they say yes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {connected ? (
          <>
            <p><b>{s.shop}</b>{s.last_sync_at ? ` · last read ${new Date(s.last_sync_at).toLocaleString()}` : " · first read in progress"}</p>
            <div className="flex flex-wrap gap-2">
              {s.manager && <Button size="sm" disabled={!!busy} onClick={() => post("sync")}>{busy === "sync" ? "Reading your shop…" : "Read it now"}</Button>}
              {s.can_connect && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => post("disconnect")}>Disconnect</Button>}
            </div>
          </>
        ) : s.can_connect ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-8 w-64" placeholder="your-shop.myshopify.com" value={shop} onChange={(e) => setShop(e.target.value)} />
            <Button size="sm" asChild={!!shop.trim()} disabled={!shop.trim()}>
              {shop.trim() ? <a href={`/api/shopify/oauth/start?store=${storeId}&shop=${encodeURIComponent(shop.trim())}`}>Connect Shopify</a> : <span>Connect Shopify</span>}
            </Button>
          </div>
        ) : <p className="text-muted-foreground">The store&apos;s owner, who also runs its business, can connect Shopify.</p>}
        {s.last_error && <p className="text-destructive">{s.last_error}</p>}
        {note && <p>{note}</p>}
        {s.recent.length > 0 && (
          <details><summary className="cursor-pointer text-xs">Recent reads</summary>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {s.recent.map((g, i) => <li key={i}>{new Date(g.at).toLocaleString()}: {g.kind} {g.outcome}{g.detail ? ` (${g.detail})` : ""}</li>)}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}


// ---------------------------------------------------------------- card payments into the store's own Square account (migration 253)
type SquareStatus = { ok: boolean; running: boolean; can_connect: boolean; majh_store: boolean | null; status: string | null; merchant: string | null
  location_name: string | null; last_error: string | null; connected_at: string | null; fee_permission: boolean; ready: boolean; provider: string | null; fee_bps: string | null }
const SQUARE_OUTCOME: Record<string, string> = {
  connected: "Square is connected. Card orders now go straight into your Square account.",
  no_fee_permission: "Square connected, but without the permission that lets MAJH take its fee, so card orders can't use it yet. Connect again and allow every permission.",
  no_card_location: "Square connected, but none of your Square locations takes card payments in US dollars. Turn on card processing for a location in Square, then connect again.",
  declined: "You declined on Square's page, so nothing was connected.", cancelled: "Nothing was connected.",
  merchant_on_another_store: "That Square account is already connected to another store on MAJH.", expired_or_used: "That connection link expired. Press Connect Square again.",
  switched_off: "Connecting Square is switched off on MAJH right now.", not_allowed: "Only the store's owner, who must also run the business, can connect it.",
  name_the_business_first: "First pick the business that sells (Online checkout, step 1).", not_configured: "MAJH's Square app isn't set up yet.", square_error: "Square didn't answer. Try again in a minute.",
}

export function StoreSquarePayments({ storeId, fallback }: { storeId: string; fallback?: React.ReactNode }) {
  const params = useSearchParams()
  const [s, setS] = useState<SquareStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const load = useCallback(async () => setS((await call("store_square_status", { p_store: storeId })) as unknown as SquareStatus), [storeId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const o = params.get("square"); if (o) setNote(SQUARE_OUTCOME[o] ?? "Square didn't connect. Try again.") }, [params])
  if (!s?.ok) return null
  if (s.majh_store) return null
  if (!s.running) return <>{fallback ?? null}</>
  const disconnect = async () => {
    if (!confirm("Disconnect Square? Card orders stop until you connect again; past orders and refunds stay in your Square dashboard.")) return
    setBusy(true)
    const res = await fetch("/api/stores/square/disconnect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ store: storeId }) })
    const r = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; reason?: string }
    setBusy(false); setNote(r.ok ? "Square disconnected." : reasonText(r.reason)); void load()
  }
  const connected = s.status === "connected"
  return (
    <Card id="square">
      <CardHeader>
        <CardTitle className="text-base">Card payments into your own Square account {s.ready ? <Badge className="ml-1">Taking cards</Badge> : connected ? <Badge variant="outline" className="ml-1">Needs attention</Badge> : <Badge variant="outline" className="ml-1">Not connected</Badge>}</CardTitle>
        <CardDescription>
          Connect your business&apos;s Square account and card orders are paid straight into it: you are the seller, Square pays you out on your usual schedule,
          and refunds and disputes show in your Square dashboard. Square takes MAJH&apos;s {s.fee_bps ? (Number(s.fee_bps) / 100).toFixed(2) : "checkout"}% fee from each sale automatically; MAJH never holds your money.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {connected && (
          <p>Connected{s.location_name ? ` · location "${s.location_name}"` : ""}{s.connected_at ? ` · since ${new Date(s.connected_at).toLocaleDateString()}` : ""}
            {!s.fee_permission && <span className="text-destructive"> · the fee permission is missing: connect again and allow every permission</span>}</p>
        )}
        {s.last_error && <p className="text-destructive">{s.last_error}</p>}
        {s.can_connect ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild disabled={busy}><a href={`/api/square/oauth/start?store=${storeId}`}>{connected ? "Connect again" : "Connect Square"}</a></Button>
            {connected && <Button variant="outline" disabled={busy} onClick={disconnect}>Disconnect</Button>}
          </div>
        ) : (
          <p className="text-muted-foreground">The store&apos;s owner, who must also run the business on MAJH, connects Square here.</p>
        )}
        {note && <p className="text-sm">{note}</p>}
      </CardContent>
    </Card>
  )
}
