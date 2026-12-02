import type { SupabaseClient } from "@supabase/supabase-js"
import { getRLS, getRLSStatus, getSchema } from "@/lib/supabase/introspection"

/*
  Platform context: schema, RLS policies, RLS on/off per table, row counts.

  Extracted from app/api/ai/context/route.ts so the same reads serve two
  callers: that admin endpoint (the Architect page's snapshot) and Ralph's
  get_platform_context tool.

  WHAT CHANGED, AND WHY

  1. A failed count is an error, not -1. The endpoint used to write -1 for a
     table it could not count. On a page a person can at least wonder about
     -1; fed to a model as a tool result, -1 is indistinguishable from a real
     number and gets reasoned on with confidence. A wrong answer that looks
     like an answer is the failure the grounding work exists to prevent. So
     counts and failures are now separate maps, and nothing in `counts` is
     anything but a count.

  2. Two authorities, kept apart on purpose.
     - STRUCTURE (schema, policies, RLS status) is read through the
       introspect_* functions, which only service_role may execute. They
       describe the database's shape, not anyone's rows.
     - ROWS (counts) are read with whatever client the caller passes. Ralph
       passes the signed-in person's session, so his counts are what RLS lets
       that person see — never the whole database, and never another tenant's
       rows. The tool says so in its result.
*/

export type ContextScope = "db.schema" | "rls" | "rls_status" | "counts"
export const CONTEXT_SCOPES: ContextScope[] = ["db.schema", "rls", "rls_status", "counts"]

export type PlatformContext = {
  schema?: { table_name: string; columns: { column_name: string; data_type: string; is_nullable: boolean }[] }[]
  rls?: {
    table: string
    policyname: string
    cmd: string
    roles: string[]
    permissive: string
    qual: string | null
    with_check: string | null
  }[]
  rls_status?: unknown
  /** Only successful counts. A table that could not be counted is in countErrors instead. */
  counts?: Record<string, number>
  countErrors?: Record<string, string>
  /** Which authority the counts were read under, stated so nobody has to infer it. */
  countsVisibleTo?: "caller" | "service_role"
  /** Scopes that failed as a whole, with why. */
  errors?: Partial<Record<ContextScope, string>>
}

export async function getPlatformContext(
  scope: ContextScope[],
  opts: {
    /** Client the counts run under. */
    rowsClient: SupabaseClient
    countsVisibleTo: "caller" | "service_role"
    /** Count only these tables. Without it, every table in the schema is counted. */
    tables?: string[]
  },
): Promise<PlatformContext> {
  const out: PlatformContext = {}
  const errors: Partial<Record<ContextScope, string>> = {}
  const want = new Set(scope)

  let rawSchema: any[] = []
  if (want.has("db.schema") || (want.has("counts") && !opts.tables?.length)) {
    try {
      const s = await getSchema()
      rawSchema = Array.isArray(s) ? s : []
    } catch (e) {
      errors["db.schema"] = e instanceof Error ? e.message : String(e)
    }
    if (want.has("db.schema") && !errors["db.schema"]) {
      out.schema = rawSchema.map((t: any) => ({
        table_name: t.table,
        columns: (t.columns ?? []).map((c: any) => ({
          column_name: c.name,
          data_type: c.type,
          is_nullable: c.nullable,
        })),
      }))
    }
  }

  if (want.has("rls")) {
    try {
      const raw = await getRLS()
      out.rls = (Array.isArray(raw) ? raw : []).map((p: any) => ({
        table: p.tablename,
        policyname: p.policyname,
        cmd: p.cmd,
        roles: p.roles ?? [],
        permissive: p.permissive,
        qual: p.qual ?? null,
        with_check: p.with_check ?? null,
      }))
    } catch (e) {
      errors.rls = e instanceof Error ? e.message : String(e)
    }
  }

  if (want.has("rls_status")) {
    try {
      out.rls_status = await getRLSStatus()
    } catch (e) {
      errors.rls_status = e instanceof Error ? e.message : String(e)
    }
  }

  if (want.has("counts")) {
    const tables = opts.tables?.length
      ? opts.tables
      : rawSchema.map((t: any) => t.table).filter((n: unknown): n is string => typeof n === "string" && n.length > 0)

    if (!tables.length && errors["db.schema"]) {
      errors.counts = "no table list: the schema read failed"
    } else {
      const counts: Record<string, number> = {}
      const countErrors: Record<string, string> = {}
      await Promise.all(
        tables.map(async (table) => {
          try {
            const { count, error } = await opts.rowsClient
              .from(table)
              .select("*", { count: "exact", head: true })
            if (error) countErrors[table] = error.message || "count failed"
            else if (typeof count !== "number") countErrors[table] = "count failed: no count returned"
            else counts[table] = count
          } catch (e) {
            countErrors[table] = e instanceof Error ? e.message : "count failed"
          }
        }),
      )
      out.counts = counts
      if (Object.keys(countErrors).length) out.countErrors = countErrors
      out.countsVisibleTo = opts.countsVisibleTo
    }
  }

  if (Object.keys(errors).length) out.errors = errors
  return out
}
