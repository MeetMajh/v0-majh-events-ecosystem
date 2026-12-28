"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/* The provider layer's picture (migration 229) and the two setup checks: Square keys and storage uploads. */
export type Overview = {
  ok: boolean
  providers: Array<{ key: string; label: string; holds_money: string; status: string; switch: string | null; running: boolean; note: string | null }>
  purposes: Array<{ key: string; label: string; description: string; for_majh: string | null; for_others: string | null
    routes: Array<{ provider: string; priority: number; scope: string; active: boolean; note: string | null }> | null }>
}

const HOLDS: Record<string, string> = { majh: "MAJH", business: "The business", organiser: "The organiser", none: "Nobody" }

export function PaymentProvidersAdmin({ overview }: { overview: Overview }) {
  const label = (k: string | null) => (k ? overview.providers.find((p) => p.key === k)?.label ?? k : null)
  const [square, setSquare] = useState<string | null>(null)
  const [cors, setCors] = useState<string | null>(null)
  async function checkSquare() {
    setSquare("Checking...")
    const r = await fetch("/api/admin/square-check").then((x) => x.json()).catch(() => null) as
      { ok?: boolean; reason?: string; environment?: string; location_found?: boolean; location?: { name: string; can_take_cards: boolean } | null } | null
    if (!r?.ok) { setSquare(`Not working: ${r?.reason ?? "no answer"}`); return }
    setSquare(r.location_found ? `Working (${r.environment}): location "${r.location?.name}", ${r.location?.can_take_cards ? "takes cards" : "can't take cards yet"}.` : "The keys work but SQUARE_LOCATION_ID doesn't match a location on the account.")
  }
  async function allowUploads() {
    setCors("Saving...")
    const r = await fetch("/api/admin/storage-cors", { method: "POST" }).then((x) => x.json()).catch(() => null) as { ok?: boolean; detail?: string } | null
    setCors(r?.ok ? r.detail ?? "Done." : `Not saved: ${r?.detail ?? "no answer"}. In Cloudflare, add a CORS rule on the bucket allowing PUT and GET from https://majhevents.com and https://www.majhevents.com.`)
  }
  const [test, setTest] = useState<string | null>(null)
  async function testUploads() {
    setTest("Testing...")
    const start = await fetch("/api/admin/storage-cors").then((x) => x.json()).catch(() => null) as { ok?: boolean; key?: string; url?: string; detail?: string } | null
    if (!start?.ok || !start.url) { setTest(`Couldn't start: ${start?.detail ?? "no answer"}`); return }
    const body = "MAJH upload check"
    const put = await fetch(start.url, { method: "PUT", body, headers: { "Content-Type": "text/plain" } }).catch(() => null)
    if (!put) { setTest("Blocked: the browser couldn't reach storage. The bucket's CORS rule isn't allowing this site yet (it can take a minute to apply)."); return }
    if (!put.ok) { setTest(`Storage answered ${put.status}. The upload link was refused.`); return }
    const done = await fetch(`/api/admin/storage-cors?key=${encodeURIComponent(start.key!)}`, { method: "DELETE" }).then((x) => x.json()).catch(() => null) as { ok?: boolean; size?: number } | null
    setTest(done?.ok && done.size === body.length ? "Working: a test file went from this browser to storage, arrived whole, and was deleted." : "The upload went through but the file couldn't be found afterwards.")
  }
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Who handles what</CardTitle>
          <CardDescription>The first running provider in each route wins. MAJH-only routes apply to MAJH&apos;s own stores and events.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3">Payment</th><th className="pr-3">MAJH&apos;s own</th><th className="pr-3">Other businesses</th><th>Routes (in order)</th></tr></thead>
            <tbody>
              {overview.purposes.map((u) => (
                <tr key={u.key} className="border-t align-top">
                  <td className="py-2 pr-3"><p className="font-medium">{u.label}</p><p className="text-xs text-muted-foreground">{u.description}</p></td>
                  <td className="pr-3">{label(u.for_majh) ?? <span className="text-muted-foreground">Paused</span>}</td>
                  <td className="pr-3">{label(u.for_others) ?? <span className="text-muted-foreground">Paused</span>}</td>
                  <td className="text-xs">{(u.routes ?? []).map((r) => `${label(r.provider)}${r.scope === "majh_only" ? " (MAJH only)" : ""}${r.active ? "" : " (off)"}`).join(" → ") || "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Providers</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {overview.providers.map((p) => (
            <div key={p.key} className="flex flex-wrap items-start gap-2 border-b pb-2 last:border-0">
              <div className="flex-1">
                <p className="font-medium">{p.label} {p.running ? <Badge>Running</Badge> : <Badge variant="outline">{p.status === "live" ? "Switched off" : p.status}</Badge>}</p>
                <p className="text-xs text-muted-foreground">Money held by: {HOLDS[p.holds_money] ?? p.holds_money}{p.switch ? ` · switch ${p.switch}` : ""}{p.note ? ` · ${p.note}` : ""}</p>
              </div>
              {p.key === "square" && <Button size="sm" variant="outline" onClick={checkSquare}>Check Square keys</Button>}
            </div>
          ))}
          {square && <p className="text-sm">{square}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Storage uploads</CardTitle>
          <CardDescription>Digital products are uploaded from the browser straight to MAJH&apos;s private storage. Allow it once.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={allowUploads}>Allow uploads from majhevents.com</Button>
            <Button size="sm" variant="outline" onClick={testUploads}>Test uploads</Button>
          </div>
          {cors && <p>{cors}</p>}
          {test && <p>{test}</p>}
        </CardContent>
      </Card>
    </div>
  )
}
