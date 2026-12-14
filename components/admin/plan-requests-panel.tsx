"use client"

import { useCallback, useEffect, useState } from "react"
import { CheckCircle, Loader2, XCircle } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  Plan-change requests from businesses (public.plan_change_requests, migration 152). Approving sets the
  business's plan (tenants.subscription_tier) and notifies the person who asked; nobody can decide their
  own request (migration 154). Billing for paid tiers starts once Stripe prices exist for them.
*/

type Req = {
  id: string
  tenant_id: string
  plan_slug: string
  current_slug: string | null
  note: string | null
  created_at: string
  tenant: { name: string } | null
}

const REASONS: Record<string, string> = {
  platform_admin_only: "Only platform owners and admins decide plan changes.",
  cannot_decide_own_request: "You asked for this change yourself, so another admin has to decide it.",
  not_open: "Someone already decided this request.",
}

export function PlanRequestsPanel() {
  const { toast } = useToast()
  const [rows, setRows] = useState<Req[] | null>(null)
  const [plans, setPlans] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const supabase = createClient()
    const [{ data }, { data: p }] = await Promise.all([
      supabase.from("plan_change_requests")
        .select("id, tenant_id, plan_slug, current_slug, note, created_at, tenant:tenants(name)")
        .eq("status", "pending").order("created_at"),
      supabase.from("pricing_plans").select("slug, name"),
    ])
    setRows((data || []).map((r: any) => ({ ...r, tenant: Array.isArray(r.tenant) ? r.tenant[0] : r.tenant })))
    setPlans(Object.fromEntries((p || []).map((x) => [x.slug, x.name])))
  }, [])
  useEffect(() => { load() }, [load])

  async function decide(id: string, decision: "approved" | "declined") {
    setBusy(id + decision)
    const { data, error } = await createClient().rpc("review_plan_change", { p_request: id, p_decision: decision, p_note: notes[id] || null })
    setBusy(null)
    const res = data as { ok: boolean; reason?: string } | null
    if (error || !res?.ok) {
      toast({ title: "Not saved", description: REASONS[res?.reason ?? ""] || error?.message || res?.reason, variant: "destructive" })
      return
    }
    toast({ title: decision === "approved" ? "Plan changed" : "Request declined", description: "The person who asked has been notified." })
    load()
  }

  return (
    <Card id="plan-requests" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Plan change requests {rows && rows.length > 0 && <Badge variant="destructive">{rows.length}</Badge>}
        </CardTitle>
        <CardDescription>Businesses asking to move between the D-024 plans.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows === null ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests waiting.</p>
        ) : rows.map((r) => (
          <div key={r.id} className="rounded-lg border p-3 text-sm">
            <p>
              <strong>{r.tenant?.name ?? "A business"}</strong>: {plans[r.current_slug ?? ""] ?? r.current_slug ?? "none"} →{" "}
              <strong>{plans[r.plan_slug] ?? r.plan_slug}</strong>
              <span className="ml-2 text-muted-foreground">{new Date(r.created_at).toLocaleDateString()}</span>
            </p>
            {r.note && <p className="mt-1 text-muted-foreground">“{r.note}”</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <Input className="max-w-xs" placeholder="Note to the business (optional)" value={notes[r.id] || ""}
                onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
              <Button size="sm" onClick={() => decide(r.id, "approved")} disabled={!!busy}>
                <CheckCircle className="mr-1.5 h-4 w-4" /> Approve
              </Button>
              <Button size="sm" variant="outline" onClick={() => decide(r.id, "declined")} disabled={!!busy}>
                <XCircle className="mr-1.5 h-4 w-4" /> Decline
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
