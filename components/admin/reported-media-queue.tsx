"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Flag, Loader2, ExternalLink, CheckCircle, Trash2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  Open community reports (media_reports, migration 150). One decision settles every open report on
  that video: Dismiss keeps it up; Remove takes it down with the note shown to its owner
  (public.review_media_report). Readable by holders of the moderate_media capability only.
*/

type Report = {
  id: string
  media_id: string
  reason: string
  details: string | null
  created_at: string
  media: { id: string; title: string; media_type: string; thumbnail_url: string | null } | null
}

export function ReportedMediaQueue() {
  const { toast } = useToast()
  const [reports, setReports] = useState<Report[] | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from("media_reports")
      .select("id, media_id, reason, details, created_at, media:player_media!media_reports_media_id_fkey(id, title, media_type, thumbnail_url)")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
    if (error) { setReports([]); return }
    setReports((data || []).map((r: any) => ({ ...r, media: Array.isArray(r.media) ? r.media[0] : r.media })))
  }, [])
  useEffect(() => { load() }, [load])

  async function decide(r: Report, decision: "dismissed" | "actioned") {
    setBusy(r.id + decision)
    const { data, error } = await createClient().rpc("review_media_report", {
      p_report: r.id, p_decision: decision, p_note: notes[r.media_id] || null,
    })
    setBusy(null)
    const res = data as { ok: boolean; reason?: string } | null
    if (error || !res?.ok) {
      toast({
        title: "Not saved",
        description: res?.reason === "staff_only" ? "Only media moderators can review reports." : error?.message || res?.reason,
        variant: "destructive",
      })
      return
    }
    toast({ title: decision === "actioned" ? "Video removed" : "Report dismissed", description: "Every open report on this video is settled." })
    load()
  }

  // group reports by video
  const byMedia = new Map<string, Report[]>()
  for (const r of reports || []) byMedia.set(r.media_id, [...(byMedia.get(r.media_id) || []), r])

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Flag className="h-4 w-4 text-red-500" /> Reported by the community
          {reports && reports.length > 0 && <Badge variant="destructive">{byMedia.size}</Badge>}
        </CardTitle>
        <CardDescription>Reports sent from the Report button on any video.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {reports === null ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : byMedia.size === 0 ? (
          <p className="text-sm text-muted-foreground">No open reports.</p>
        ) : (
          [...byMedia.entries()].map(([mediaId, rs]) => {
            const first = rs[0]
            return (
              <div key={mediaId} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{first.media?.title || "Untitled"}</p>
                    <p className="text-xs text-muted-foreground">
                      {rs.length} report{rs.length === 1 ? "" : "s"} · first {new Date(first.created_at).toLocaleString()}
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/media/${mediaId}`} target="_blank"><ExternalLink className="mr-2 h-4 w-4" />Watch</Link>
                  </Button>
                </div>
                <ul className="mt-2 space-y-1 text-sm">
                  {rs.map((r) => (
                    <li key={r.id}>
                      <Badge variant="secondary" className="mr-2">{r.reason.replace(/_/g, " ")}</Badge>
                      {r.details}
                    </li>
                  ))}
                </ul>
                <Textarea
                  className="mt-2" rows={2}
                  placeholder="Note to the uploader if you remove it (optional)"
                  value={notes[mediaId] || ""}
                  onChange={(e) => setNotes({ ...notes, [mediaId]: e.target.value })}
                />
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => decide(first, "dismissed")} disabled={!!busy}>
                    {busy === first.id + "dismissed" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-2 h-4 w-4" />}
                    Keep it up
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => decide(first, "actioned")} disabled={!!busy}>
                    {busy === first.id + "actioned" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                    Remove video
                  </Button>
                </div>
              </div>
            )
          })
        )}
      </CardContent>
    </Card>
  )
}
