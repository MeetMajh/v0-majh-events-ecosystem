"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { parseCsv } from "@/lib/csv"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

/*
  Bring your data (migration 263). A business keeps using the systems it has; MAJH takes what they export and joins it up:
  - CustomerImport / SalesImport: the CSV is read in the browser (lib/csv.ts) and sent as rows keyed by its own headers to customer_import /
    sales_import, which map headers through the rows in core.intake_columns. Preview first; nothing changes until Import.
  - The overview (business_intake): customers, which of them are MAJH members (only those who said yes), sales by day.
  - JournalExport: the business's MAJH books as a QuickBooks journal import (/api/business/journal), with its own account names.
  - BusinessLinks: on the member's side, "Businesses that know you": yes or no for each (my_business_links, business_link_decide).
*/

type Res = { ok?: boolean; reason?: string; [k: string]: unknown }
async function rpc<T = Res>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, reason: error.message } as T
  return data as T
}
const money = (c: number | null | undefined, cur = "USD") =>
  c == null ? "—" : new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(c / 100)
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString() : "—")

const REASONS: Record<string, string> = {
  not_allowed: "Only the business's owners and admins can do this.",
  sign_in: "Sign in first.",
  empty_file: "That file has no rows.",
  too_many_rows: "That file has more rows than one import takes. Split it.",
  bad_source: "Give the system a short name (letters, numbers, dashes).",
  no_customer_key: "No column we recognise as a customer id, e-mail, phone or member number. Rename a header and try again.",
  no_sale_columns: "We need a sale id, a date and an amount column. Rename headers to match and try again.",
  not_found: "Not found.",
  bad_range: "Pick a range of at most a year, start before end.",
}
const reasonText = (r?: string) => (r ? REASONS[r] ?? r : "Something went wrong.")

export type DataBusiness = { id: string; name: string }

type Intake = {
  ok: boolean; reason?: string
  business: { id: string; name: string; currency: string; timezone: string }
  customers: { total: number; members: number; waiting: number; sources: Record<string, number>
    list: Array<{ id: string; name: string | null; email: string | null; phone: string | null; source: string; visits: number | null; spend_cents: number | null; last_seen: string | null
      member: { number: string; tiers: string[] | null } | null; sales_in_range: number }> }
  sales: { count: number; gross_cents: number; tax_cents: number; currencies: string[]; from_members_cents: number; with_customer: number }
  by_day: Array<{ day: string; count: number; gross_cents: number }>
  runs: Array<{ kind: string; source: string; file: string | null; rows: number; created: number; updated: number; problems: number; at: string }>
}

export function BringYourData({ businesses }: { businesses: DataBusiness[] }) {
  const [biz, setBiz] = useState(businesses[0]?.id ?? "")
  const [data, setData] = useState<Intake | null>(null)
  const [search, setSearch] = useState("")
  const load = useCallback(async () => {
    if (!biz) return
    setData(await rpc<Intake>("business_intake", { p_business: biz, p_search: search || null }))
  }, [biz, search])
  useEffect(() => { void load() }, [load])

  if (!businesses.length) {
    return <Card><CardContent className="p-4 text-sm">You don&apos;t run a business on MAJH yet. <Link href="/dashboard/store" className="underline">Open a store</Link> or ask your business&apos;s owner to add you as an admin.</CardContent></Card>
  }
  const cur = data?.business?.currency ?? "USD"
  return (
    <div className="space-y-4">
      {businesses.length > 1 && (
        <label className="flex items-center gap-2 text-sm">Business
          <select className="rounded-md border bg-background px-2 py-1" value={biz} onChange={(e) => { setBiz(e.target.value); setData(null) }}>
            {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {data && !data.ok && <p className="text-sm text-destructive">{reasonText(data.reason)}</p>}
      {data?.ok && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Customers" value={String(data.customers.total)} />
          <Stat label="Of them MAJH members" value={String(data.customers.members)} note={data.customers.waiting ? `${data.customers.waiting} asked, waiting for their yes` : undefined} />
          <Stat label="Sales, last 30 days" value={money(data.sales.gross_cents, data.sales.currencies[0] ?? cur)} note={`${data.sales.count} sale${data.sales.count === 1 ? "" : "s"}${data.sales.currencies.length > 1 ? `, ${data.sales.currencies.join(" + ")}` : ""}`} />
          <Stat label="From members" value={money(data.sales.from_members_cents, data.sales.currencies[0] ?? cur)} note={`${data.sales.with_customer} sale${data.sales.with_customer === 1 ? "" : "s"} tied to a customer`} />
        </div>
      )}
      <CustomerImport business={biz} onDone={load} />
      <SalesImport business={biz} currency={cur} onDone={load} />
      <JournalExport business={biz} />
      {data?.ok && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your customers</CardTitle>
            <CardDescription>Everyone from your imports. A customer shows a MAJH member number only after they said yes to linking you: MAJH never tells you who is on MAJH from your own list.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Input placeholder="Search name, e-mail, phone or id" value={search} onChange={(e) => setSearch(e.target.value)} />
            {data.customers.list.length === 0 ? <p className="text-muted-foreground">No customers yet. Import a customer list above.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead><tr className="border-b"><th className="py-1 pr-2">Name</th><th className="pr-2">Contact</th><th className="pr-2">From</th><th className="pr-2">Spend</th><th className="pr-2">Last seen</th><th className="pr-2">Sales (30 days)</th><th>MAJH</th></tr></thead>
                  <tbody>
                    {data.customers.list.map((c) => (
                      <tr key={c.id} className="border-b last:border-0">
                        <td className="py-1 pr-2">{c.name ?? "—"}</td>
                        <td className="pr-2">{c.email ?? c.phone ?? "—"}</td>
                        <td className="pr-2">{c.source}</td>
                        <td className="pr-2">{money(c.spend_cents, cur)}</td>
                        <td className="pr-2">{when(c.last_seen)}</td>
                        <td className="pr-2">{c.sales_in_range}</td>
                        <td>{c.member ? <Badge variant="secondary">{c.member.number}{c.member.tiers?.length ? ` · ${c.member.tiers.join(", ")}` : ""}</Badge> : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.by_day.length > 0 && (
              <div>
                <p className="mb-1 font-medium">Sales by day (from your imports)</p>
                <div className="flex flex-wrap gap-2 text-xs">{data.by_day.map((d) => <span key={d.day} className="rounded border px-2 py-0.5">{d.day}: {money(d.gross_cents, cur)} ({d.count})</span>)}</div>
              </div>
            )}
            {data.runs.length > 0 && (
              <div>
                <p className="mb-1 font-medium">Imports</p>
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {data.runs.map((r, i) => <li key={i}>{new Date(r.at).toLocaleString()}: {r.kind} from {r.source}{r.file ? ` (${r.file})` : ""}: {r.rows} rows, {r.created} new, {r.updated} updated{r.problems ? `, ${r.problems} left out` : ""}</li>)}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-semibold">{value}</p>{note && <p className="text-xs text-muted-foreground">{note}</p>}</CardContent></Card>
}

type ImportResult = {
  ok: boolean; reason?: string; committed?: boolean; mapping?: Record<string, string>; unmapped?: string[]
  sample?: Array<Record<string, unknown>>; problems?: Array<{ row: number; reason: string; name?: string; external_id?: string }>
  counts?: Record<string, number>
}

const SOURCES = ["square", "shopify", "lightspeed", "toast", "clover", "quickbooks", "hubspot", "csv"]

function FileImport({ kind, business, currency, onDone }: { kind: "customers" | "sales"; business: string; currency?: string; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; rows: Record<string, string>[] } | null>(null)
  const [source, setSource] = useState("square")
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const fn = kind === "customers" ? "customer_import" : "sales_import"

  async function run(commit: boolean, rows = file?.rows, name = file?.name, src = source) {
    if (!rows || !business) return
    setBusy(true); setNote(null)
    const r = await rpc<ImportResult>(fn, { p_business: business, p_rows: rows, p_commit: commit, p_options: { source: src, currency: currency ?? null }, p_file: name ?? null })
    setBusy(false)
    if (!r.ok) { setPreview(r.mapping ? r : null); setNote(reasonText(r.reason)); return }
    if (commit) {
      const c = r.counts ?? {}
      setNote(kind === "customers"
        ? `Imported: ${c.create} new, ${c.update} updated${c.linked ? `, ${c.linked} linked by member number` : ""}${c.suggested ? `, ${c.suggested} asked whether to link their MAJH membership` : ""}${c.problems ? `, ${c.problems} left out (below)` : ""}.`
        : `Imported: ${c.create} sale${c.create === 1 ? "" : "s"}${c.already ? `, ${c.already} already here` : ""}${c.merged ? `, ${c.merged} extra line${c.merged === 1 ? "" : "s"} added to orders` : ""}${c.problems ? `, ${c.problems} left out (below)` : ""}.`)
      setPreview(c.problems ? r : null)
      if (!c.problems) { setFile(null); if (input.current) input.current.value = "" }
      onDone()
    } else setPreview(r)
  }
  async function pick(f: File | undefined) {
    if (!f) return
    if (f.size > 8 * 1024 * 1024) { setNote("That file is over 8 MB. Export a shorter range or split it."); return }
    const { rows } = parseCsv(await f.text())
    if (!rows.length) { setNote(reasonText("empty_file")); return }
    setFile({ name: f.name, rows }); setPreview(null)
    await run(false, rows, f.name)
  }
  const c = preview?.counts
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">From
          <select className="rounded-md border bg-background px-2 py-1" value={source} onChange={(e) => { setSource(e.target.value); if (file) void run(false, file.rows, file.name, e.target.value) }}>
            {SOURCES.map((s) => <option key={s} value={s}>{s === "csv" ? "another system / my own sheet" : s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
        </label>
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" className="text-xs" onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      {note && <p className="text-sm">{note}</p>}
      {preview?.mapping && (
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-xs">Columns we read: {Object.entries(preview.mapping).map(([k, v]) => `${v} → ${k.replace(/_/g, " ")}`).join(" · ") || "none"}</p>
          {!!preview.unmapped?.length && <p className="text-xs text-muted-foreground">Not used: {preview.unmapped.join(", ")}</p>}
          {c && !preview.committed && (
            <p className="text-xs">
              {kind === "customers" ? `${c.create} new, ${c.update} already on file` : `${c.create} new sale${c.create === 1 ? "" : "s"}, ${c.already ?? 0} already here`}
              {c.blank ? `, ${c.blank} blank row${c.blank === 1 ? "" : "s"} skipped` : ""}{c.problems ? `, ${c.problems} with a problem` : ""}.
            </p>
          )}
          {!!preview.problems?.length && (
            <ul className="max-h-40 overflow-auto text-xs text-destructive">
              {preview.problems.map((p) => <li key={p.row}>Row {p.row}{p.name ? ` (${p.name})` : p.external_id ? ` (${p.external_id})` : ""}: {p.reason}</li>)}
            </ul>
          )}
          {c && !preview.committed && (c.create > 0 || (c.update ?? 0) > 0) && (
            <Button size="sm" disabled={busy} onClick={() => run(true)}>{busy ? "Importing…" : `Import ${file?.name ?? "file"}`}</Button>
          )}
        </div>
      )}
    </div>
  )
}

function CustomerImport({ business, onDone }: { business: string; onDone: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import your customer list</CardTitle>
        <CardDescription>
          The CSV your point of sale, shop or CRM exports (Square: Customers → Export; Shopify: Customers → Export; Lightspeed, Toast or a spreadsheet work too).
          Customers are matched by their id in that system, then e-mail, then phone, so a fresh export updates them. If a customer showed their MAJH member card,
          put the number in a &quot;Member number&quot; column and they are linked straight away; anyone else whose e-mail matches a MAJH account is asked first,
          and you see the link only after they say yes.
        </CardDescription>
      </CardHeader>
      <CardContent><FileImport kind="customers" business={business} onDone={onDone} /></CardContent>
    </Card>
  )
}

function SalesImport({ business, currency, onDone }: { business: string; currency: string; onDone: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import your sales</CardTitle>
        <CardDescription>
          A transactions or orders export (Square: Transactions → Export; Shopify: Orders → Export; most tills have one). Each sale needs an id, a date and an amount;
          a sale already imported is skipped, so exports can overlap. Amounts are taken as {currency} (your business&apos;s currency) and times in your business&apos;s time zone
          unless the file says otherwise. This is a copy for seeing your business in one place: it doesn&apos;t change your books, because the system that took the money keeps those.
        </CardDescription>
      </CardHeader>
      <CardContent><FileImport kind="sales" business={business} currency={currency} onDone={onDone} /></CardContent>
    </Card>
  )
}

type Journal = { ok: boolean; reason?: string; lines: unknown[]; debits_cents: number; credits_cents: number; balanced: boolean; unbalanced_days: string[]
  accounts: Array<{ id: string; kind: "account" | "category"; majh_name: string; external_name: string | null }> }

function JournalExport({ business }: { business: string }) {
  const today = new Date()
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  const [from, setFrom] = useState(iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)))
  const [to, setTo] = useState(iso(new Date(today.getFullYear(), today.getMonth(), 0)))
  const [test, setTest] = useState(false)
  const [j, setJ] = useState<Journal | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(async () => {
    if (!business) return
    const r = await rpc<Journal>("accounting_journal_export", { p_business: business, p_from: from, p_to: to, p_include_test: test })
    setJ(r)
    if (r.ok) setNames(Object.fromEntries(r.accounts.map((a) => [a.id, a.external_name ?? ""])))
  }, [business, from, to, test])
  useEffect(() => { void load() }, [load])
  async function saveName(id: string) {
    const r = await rpc("accounting_account_map_set", { p_business: business, p_ref: id, p_name: names[id] ?? "" })
    setMsg(r.ok ? "Saved. The next download uses it." : reasonText(r.reason)); if (r.ok) void load()
  }
  const href = `/api/business/journal?business=${business}&from=${from}&to=${to}${test ? "&test=1" : ""}`
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Send your MAJH books to your accountant</CardTitle>
        <CardDescription>
          Everything MAJH booked for this business (store orders, memberships, fees) as journal entries in the layout QuickBooks Online imports
          (Settings → Import data → Journal entries). Each entry debits and credits the same amount. Name each MAJH account after the one in your own books so the import lands in the right place.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">From <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></label>
          <label className="flex items-center gap-1">To <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></label>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} /> include test entries</label>
        </div>
        {j && !j.ok && <p className="text-destructive">{reasonText(j.reason)}</p>}
        {j?.ok && (
          <>
            <p className="text-xs">
              {j.lines.length} line{j.lines.length === 1 ? "" : "s"}, debits {money(j.debits_cents)}, credits {money(j.credits_cents)}{" "}
              {j.balanced ? <Badge variant="secondary">balanced</Badge> : <Badge variant="destructive">not balanced</Badge>}
              {!!j.unbalanced_days.length && <span className="text-destructive"> Days to check with your accountant: {j.unbalanced_days.join(", ")}</span>}
            </p>
            {j.lines.length > 0
              ? <Button asChild size="sm"><a href={href}>Download QuickBooks journal (.csv)</a></Button>
              : <p className="text-xs text-muted-foreground">Nothing booked in this range.</p>}
            {j.accounts.length > 0 && (
              <details>
                <summary className="cursor-pointer text-xs">Your account names ({j.accounts.filter((a) => a.external_name).length} of {j.accounts.length} set)</summary>
                <div className="mt-2 space-y-1">
                  {j.accounts.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="w-64 truncate" title={a.majh_name}>{a.kind === "account" ? "Money: " : ""}{a.majh_name}</span>
                      <Input className="h-7 w-56" placeholder="Name in your books (e.g. Sales:Retail)" value={names[a.id] ?? ""} onChange={(e) => setNames({ ...names, [a.id]: e.target.value })} />
                      <Button size="sm" variant="outline" className="h-7" onClick={() => saveName(a.id)}>Save</Button>
                    </div>
                  ))}
                  {msg && <p className="text-xs">{msg}</p>}
                </div>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

type Link_ = { customer: string; business: string; status: "suggested" | "accepted" | "declined"; matched_by: string; suggested_at: string; decided_at: string | null }

export function BusinessLinks() {
  const [links, setLinks] = useState<Link_[] | null>(null)
  const load = useCallback(async () => { setLinks(await rpc<Link_[]>("my_business_links")) }, [])
  useEffect(() => { void load() }, [load])
  if (!Array.isArray(links) || links.length === 0) return null
  const decide = async (id: string, accept: boolean) => { await rpc("business_link_decide", { p_customer: id, p_accept: accept }); void load() }
  return (
    <Card id="businesses">
      <CardHeader>
        <CardTitle className="text-base">Businesses that know you</CardTitle>
        <CardDescription>These businesses have you in their own customer records. Say yes and they see your member number and tier, so your visits and purchases there count on one record. Say no and they see nothing. You can change your mind.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {links.map((l) => (
          <div key={l.customer} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
            <div>
              <p className="font-medium">{l.business}</p>
              <p className="text-xs text-muted-foreground">
                {l.status === "suggested" ? `Matched by your ${l.matched_by === "member_number" ? "member number" : l.matched_by === "phone" ? "phone number" : "e-mail"}. Waiting for your answer.`
                  : l.status === "accepted" ? `Linked${l.decided_at ? ` since ${when(l.decided_at)}` : ""}.` : "You said no."}
              </p>
            </div>
            <div className="flex gap-2">
              {l.status !== "accepted" && <Button size="sm" onClick={() => decide(l.customer, true)}>Yes, link</Button>}
              {l.status !== "declined" && <Button size="sm" variant="outline" onClick={() => decide(l.customer, false)}>{l.status === "accepted" ? "Unlink" : "No"}</Button>}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
