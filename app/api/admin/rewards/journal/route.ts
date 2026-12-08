import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { activeBusiness } from "@/lib/business"

export const dynamic = "force-dynamic"

/*
  The REWARDS-001 journal plan as CSV, for the accountant.

  Read with the caller's own session through `public.reward_journal_plan`,
  so it returns only what RLS lets them read (finance holders of the tenant).
  Every line carries its entry, source and memo, so each figure can be traced
  back to the points row, voucher, redemption, pool or statement it came from.

    GET /api/admin/rewards/journal?tenant=<uuid>&from=YYYY-MM-DD&to=YYYY-MM-DD
*/

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function cell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v)
  // Quote everything, double inner quotes, and defuse spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const supabase = await createClient()
  // The business the person is acting for, unless ?tenant= names one (RLS still decides).
  const tenant = url.searchParams.get("tenant") ?? (await activeBusiness(supabase))?.tenantId ?? ""
  const from = url.searchParams.get("from")
  const to = url.searchParams.get("to")
  if (!UUID_RE.test(tenant)) return NextResponse.json({ error: "tenant must be a uuid" }, { status: 422 })
  if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) {
    return NextResponse.json({ error: "from and to are YYYY-MM-DD" }, { status: 422 })
  }

  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 })

  const { data, error } = await supabase.rpc("reward_journal_plan", { p_tenant: tenant, p_from: from, p_to: to })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  const rows = (data ?? []) as Record<string, unknown>[]
  const cols = ["occurred_at", "entry", "source_type", "source_id", "account", "account_name", "debit_cents", "credit_cents", "provisional", "memo"]
  const lines = [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))]
  const debits = rows.reduce((s, r) => s + Number(r.debit_cents ?? 0), 0)
  const credits = rows.reduce((s, r) => s + Number(r.credit_cents ?? 0), 0)
  lines.push(`# lines ${rows.length}; debits ${debits}; credits ${credits}; difference ${debits - credits}; policy REWARDS-001; generated ${new Date().toISOString()}`)

  const name = `rewards-journal-${tenant.slice(0, 8)}-${from ?? "start"}-${to ?? "now"}.csv`
  return new NextResponse(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  })
}
