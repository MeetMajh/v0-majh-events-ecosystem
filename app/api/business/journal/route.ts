import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

/*
  GET /api/business/journal?business=<core tenant>&from=YYYY-MM-DD&to=YYYY-MM-DD[&test=1][&format=json]
  A business's MAJH books (core.fin_entries) as journal entries in the layout QuickBooks Online imports (Settings -> Import data ->
  Journal entries): Journal No., Journal Date, Account Name, Debits, Credits, Description, Name. Built by accounting_journal_export
  (migration 263) with the caller's own session, so only the business's owners/admins (or platform admins) get a file. Account names
  are the business's own where it set them. Sensitive: never cached.
*/
type Line = { journal_no: string; journal_date: string; account_name: string; debit_cents: number; credit_cents: number; description: string; name: string }
type Exp = { ok: boolean; reason?: string; business: string; lines: Line[]; balanced: boolean; unbalanced_days: string[] }

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s                 // keep spreadsheets from running a cell as a formula
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const amount = (c: number) => (c ? (c / 100).toFixed(2) : "")
const isDate = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const business = q.get("business"); const from = q.get("from"); const to = q.get("to")
  if (!business || !/^[0-9a-f-]{36}$/i.test(business) || !isDate(from) || !isDate(to)) {
    return NextResponse.json({ error: "Give business, from and to (YYYY-MM-DD)." }, { status: 400 })
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Sign in as an owner or admin of the business." }, { status: 401 })
  const { data, error } = await supabase.rpc("accounting_journal_export", { p_business: business, p_from: from, p_to: to, p_include_test: q.get("test") === "1" })
  const e = data as Exp | null
  if (error || !e?.ok) {
    const reason = e?.reason ?? error?.message ?? "failed"
    return NextResponse.json({ error: reason === "not_allowed" ? "Only the business's owners and admins can download its books." : reason === "bad_range" ? "Pick a range of at most a year, start before end." : reason },
      { status: reason === "not_allowed" ? 403 : 400 })
  }
  if (q.get("format") === "json") return NextResponse.json(e, { headers: { "cache-control": "no-store" } })
  const rows = [["Journal No.", "Journal Date", "Account Name", "Debits", "Credits", "Description", "Name"],
    ...e.lines.map((l) => [l.journal_no, l.journal_date, l.account_name, amount(l.debit_cents), amount(l.credit_cents), l.description, l.name])]
  const body = rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
  const base = e.business.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "business"
  return new NextResponse(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${base}-journal-${from}-to-${to}.csv"`,
      "cache-control": "no-store",
    },
  })
}
