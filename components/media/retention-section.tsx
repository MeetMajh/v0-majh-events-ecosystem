import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PinButton } from "@/components/media/pin-button"
import { KeepButtons } from "@/components/media/keep-buttons"
import { ArchiveControls } from "@/components/media/archive-controls"

/*
  The allowance and "what happens next" for one business or one person (public.media_retention_status, migration 190).
  Rules are rows a platform admin changes on /dashboard/admin/media-retention. Nothing moves until the archive lane
  (phase 4, Cloudflare R2) is switched on: archive_running says so.
*/
export type RetentionStatus = {
  ok: boolean
  reason?: string
  scope: "mine" | "business"
  archive_running: boolean
  rule: {
    plan: string; hot_minutes: number; hot_days: number; archive_days: number; notice_gap_days: number
    keep_first_days: number; keep_second_days: number; keep_later_days: number; forever_from_keep: number; clip_exempt_seconds: number
  }
  hot_minutes_used: number
  over_by_minutes: number
  videos: Array<{
    id: string; title: string | null; media_type: string; minutes: number; tier: string; pinned: boolean; exempt: boolean; archive_note: string | null
    last_active: string; keep_count: number; keep_forever: boolean
    action: "archive_early" | "archive" | "archiving" | "notice_1" | "notice_2" | "delete" | null; action_at: string | null; forever_offered: boolean
  }>
}

const PLAN: Record<string, string> = { free: "Community", starter: "Club", pro: "Pro League", enterprise: "Enterprise", person: "Personal", contract: "Contract terms" }
const ACTION: Record<string, string> = {
  archive_early: "Over the allowance: moves to the archive first",
  archive: "Moves to the archive",
  archiving: "Being copied to the archive",
  notice_1: "First deletion notice",
  notice_2: "Second deletion notice",
  delete: "Deleted unless kept",
}
const hrs = (m: number) => (m >= 60 ? `${Math.round((m / 60) * 10) / 10} h` : `${Math.round(m)} min`)

export function RetentionSection({ s, isPlatform }: { s: RetentionStatus; isPlatform: boolean }) {
  const pct = s.rule.hot_minutes > 0 ? Math.min(100, (s.hot_minutes_used / s.rule.hot_minutes) * 100) : 100
  const due = s.videos.filter((v) => v.action)
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Allowance: {PLAN[s.rule.plan] ?? s.rule.plan}</CardTitle>
          <CardDescription>
            {hrs(s.rule.hot_minutes)} of video kept on Mux at once (clips up to {s.rule.clip_exempt_seconds} seconds don&apos;t count). A video
            moves to the archive after {s.rule.hot_days} days without a play, unless pinned; it stays archived {s.rule.archive_days} days, then two
            deletion notices {s.rule.notice_gap_days} days apart. &quot;Keep archived&quot; adds {s.rule.keep_first_days} days, then {s.rule.keep_second_days},
            then {s.rule.keep_later_days} each time; &quot;Keep forever&quot; is offered from the {s.rule.forever_from_keep === 3 ? "third" : `#${s.rule.forever_from_keep}`} time.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="h-3 w-full overflow-hidden rounded bg-muted">
            <div className={`h-full ${s.over_by_minutes > 0 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="text-sm">
            {hrs(s.hot_minutes_used)} used of {hrs(s.rule.hot_minutes)}
            {s.over_by_minutes > 0 && <span className="text-destructive"> · over by {hrs(s.over_by_minutes)}: the oldest unpinned videos archive first</span>}
          </p>
          {s.archive_running ? (
            <p className="rounded border border-dashed p-2 text-xs text-muted-foreground">
              The archive is on: videos due move to the archive (Cloudflare R2) within the hour and keep playing from there. You get a
              notification at each step, and two notices before anything is deleted.
            </p>
          ) : (
            <p className="rounded border border-dashed p-2 text-xs text-muted-foreground">
              Nothing moves yet: the archive (Cloudflare R2) isn&apos;t switched on. The dates below show what will happen once it is, and you&apos;ll
              get a notice before anything is deleted.
            </p>
          )}
          {isPlatform && (
            <div className="space-y-2">
              <p className="text-xs"><Link className="underline" href="/dashboard/admin/media-retention">Change the rules</Link></p>
              <ArchiveControls running={s.archive_running} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What happens next</CardTitle>
          <CardDescription>Due in the next 30 days, or over the allowance. Pin a video to keep it on Mux.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {due.length === 0 && <p className="text-sm text-muted-foreground">Nothing is due in the next 30 days.</p>}
          {due.map((v) => <VideoRow key={v.id} v={v} rule={s.rule} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Every kept video</CardTitle><CardDescription>Newest activity first.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          {s.videos.length === 0 && <p className="text-sm text-muted-foreground">No videos kept on Mux.</p>}
          {s.videos.map((v) => <VideoRow key={v.id} v={v} rule={s.rule} />)}
        </CardContent>
      </Card>
    </>
  )
}

function VideoRow({ v, rule }: { v: RetentionStatus["videos"][number]; rule: RetentionStatus["rule"] }) {
  const keepDays = v.keep_count === 0 ? rule.keep_first_days : v.keep_count === 1 ? rule.keep_second_days : rule.keep_later_days
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
      <div className="min-w-0">
        <Link href={`/media/${v.id}`} className="font-medium underline">{v.title || "Untitled"}</Link>
        <p className="text-xs text-muted-foreground">
          {v.media_type.replace("_", " ")} · {hrs(v.minutes)} · last active {new Date(v.last_active).toLocaleDateString()}
          {v.exempt && " · short clip, doesn't count"}
          {v.action === "archiving" && ` · ${ACTION.archiving}`}
          {v.action && v.action !== "archiving" && v.action_at && ` · ${ACTION[v.action]} ${new Date(v.action_at) <= new Date() ? "now" : `on ${new Date(v.action_at).toLocaleDateString()}`}`}
          {v.keep_forever && " · kept forever"}
        </p>
        {v.archive_note && <p className="text-xs text-amber-600">{v.archive_note}</p>}
      </div>
      <div className="flex items-center gap-2">
        {v.tier !== "hot" && <Badge variant="outline">{v.tier}</Badge>}
        {v.tier === "archived" && !v.keep_forever && <KeepButtons mediaId={v.id} foreverOffered={v.forever_offered} keepDays={keepDays} />}
        {v.tier === "hot" && !v.exempt && <PinButton mediaId={v.id} pinned={v.pinned} />}
      </div>
    </div>
  )
}
