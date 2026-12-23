"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { callRpc } from "@/lib/overlay-boards"

export type QueueItem = { id: string; sponsor: string; kind: string; name: string; image_url: string | null; headline: string | null; cta_label: string | null; destination_url: string | null; created_at: string }

/* Moderators approve or reject sponsor assets before they can appear on any stream (sponsor_asset_review, migration 204). */
export function SponsorReviewQueue({ items }: { items: QueueItem[] }) {
  const router = useRouter()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, "approved" | "rejected">>({})
  const decide = async (id: string, decision: "approved" | "rejected") => {
    setError(null)
    const r = await callRpc("sponsor_asset_review", { p_asset: id, p_decision: decision, p_note: notes[id] ?? null })
    if (!r.ok) { setError(r.error!); return }
    setDone((d) => ({ ...d, [id]: decision }))
    router.refresh()
  }
  const left = items.filter((a) => !done[a.id])
  const decided = Object.values(done)
  if (left.length === 0 && decided.length === 0) return <p className="text-sm text-muted-foreground">Nothing is waiting for review.</p>
  return (
    <div className="space-y-3">
      {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {decided.length > 0 && (
        <p className="rounded-md bg-green-500/10 px-3 py-2 text-sm text-green-600">
          {decided.filter((d) => d === "approved").length} approved, {decided.filter((d) => d === "rejected").length} rejected this visit.
          {left.length === 0 ? " Nothing else is waiting." : ""}
        </p>
      )}
      {left.map((a) => (
        <Card key={a.id}>
          <CardContent className="space-y-2 pt-4 text-sm">
            <div className="flex flex-wrap items-start gap-3">
              {a.image_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={a.image_url} alt="" className="h-16 max-w-[160px] rounded bg-neutral-800 object-contain p-1" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{a.sponsor} · {a.name} <span className="text-xs text-muted-foreground">({a.kind})</span></p>
                {a.headline && <p>{a.headline}{a.cta_label ? ` · ${a.cta_label}` : ""}</p>}
                <p className="break-all text-xs text-muted-foreground">Sends viewers to: {a.destination_url ?? "the sponsor's website"}</p>
                <p className="text-xs text-muted-foreground">Sent {new Date(a.created_at).toLocaleString()}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Input className="flex-1" placeholder="Reason, if rejecting (the sponsor sees it)" value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
              <Button type="button" variant="outline" onClick={() => decide(a.id, "rejected")}>Reject</Button>
              <Button type="button" onClick={() => decide(a.id, "approved")}>Approve</Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
