import Link from "next/link"
import { redirect } from "next/navigation"
import { Clapperboard, Film, Link2, Upload } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { one } from "@/lib/supabase/one"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { AddByLink } from "@/components/media/add-by-link"
import { myBusinesses } from "@/lib/business"

export const dynamic = "force-dynamic"
export const metadata = { title: "VODs and clips" }

/*
  /dashboard/media/library: the VOD and clip registries (stream_vods, stream_clips, migration 181), each row kept in
  step with its video in the media library. Add a VOD or clip by uploading a file (straight to Mux) or by pasting a
  YouTube, Twitch, Kick or Mux link. Everything listed here is real: its page, its status and its counts.
  You see your own rows; moderators see everyone's (the April demo rows stay hidden).
*/

type Engagement = { id: string; view_count: number | null; like_count: number | null; comment_count: number | null; share_count: number | null; visibility: string | null; player_id: string }
type Row = { id: string; media_id: string | null; title: string; status: string | null; is_public: boolean | null; duration_seconds: number | null; published_at: string | null; created_at: string | null; media: Engagement | Engagement[] | null }

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  ready: { label: "Ready", variant: "default" },
  processing: { label: "Processing", variant: "secondary" },
  deleted: { label: "Removed", variant: "destructive" },
  failed: { label: "Failed", variant: "destructive" },
}

function Table({ rows, kind }: { rows: Row[]; kind: "vod" | "clip" }) {
  if (!rows.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        {kind === "vod" ? "No VODs yet. Upload a recording or paste a link above; it appears here right away." : "No clips yet. Upload one, paste a link, or clip a live Studio stream."}
      </p>
    )
  }
  return (
    <div className="divide-y rounded-lg border">
      {rows.map((r) => {
        const m = one(r.media)
        const st = STATUS[r.status ?? ""] ?? { label: r.status ?? "?", variant: "outline" as const }
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1">
              {r.media_id ? (
                <Link href={`/media/${r.media_id}`} className="font-medium hover:text-primary hover:underline">{r.title}</Link>
              ) : (
                <span className="font-medium">{r.title}</span>
              )}
              <p className="text-xs text-muted-foreground">
                {new Date(r.published_at ?? r.created_at ?? Date.now()).toLocaleDateString()}
                {r.duration_seconds ? ` · ${Math.round(r.duration_seconds / 60)} min` : ""}
                {m?.visibility && m.visibility !== "public" ? ` · ${m.visibility}` : ""}
              </p>
            </div>
            <Badge variant={st.variant}>{st.label}</Badge>
            <span className="w-full text-xs text-muted-foreground sm:w-auto">
              {m?.view_count ?? 0} views · {m?.like_count ?? 0} likes · {m?.comment_count ?? 0} comments · {m?.share_count ?? 0} shares
            </span>
          </div>
        )
      })}
    </div>
  )
}

export default async function MediaLibraryPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=${encodeURIComponent("/dashboard/media/library")}`)

  const cols = "id, media_id, title, status, is_public, duration_seconds, published_at, created_at, media:player_media(id, view_count, like_count, comment_count, share_count, visibility, player_id)"
  const [{ data: vods }, { data: clips }, { data: isMod }] = await Promise.all([
    supabase.from("stream_vods").select(cols).eq("is_demo", false).order("created_at", { ascending: false }).limit(200),
    supabase.from("stream_clips").select(cols).eq("is_demo", false).order("created_at", { ascending: false }).limit(200),
    supabase.rpc("can_moderate_media_check"),
  ])
  const mine = (rows: Row[] | null) => (rows ?? []).filter((r) => isMod === true || one(r.media)?.player_id === user.id)

  // owners and admins of a business (and platform admins) can open the storage report
  const { data: platformAdmin } = await supabase.rpc("is_platform_admin")
  const canSeeStorage = platformAdmin === true || (await myBusinesses(supabase)).some((b) => ["owner", "admin"].includes(b.role))

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold">VODs and clips</h1>
        <p className="text-muted-foreground">
          {isMod === true ? "Every VOD and clip on MAJH (you moderate media)." : "Your VODs and clips."} Each one has its own page with views,
          likes, comments and shares. Replays and broadcasts are listed publicly on{" "}
          <Link href="/live/vods" className="text-primary underline">Replays</Link>, clips on{" "}
          <Link href="/clips" className="text-primary underline">Clips</Link>.
          {canSeeStorage && (
            <>
              {" "}What your business stores and what it costs a month:{" "}
              <Link href="/dashboard/media/storage" className="text-primary underline">Video storage</Link>.
            </>
          )}
          {" "}How long your own videos are kept, and pins:{" "}
          <Link href="/dashboard/media/storage?mine=1" className="text-primary underline">My video storage</Link>.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Film className="h-5 w-5" />Add a VOD</CardTitle>
            <CardDescription>A full stream, session or tournament broadcast.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild><Link href="/dashboard/media/upload?type=vod"><Upload className="mr-2 h-4 w-4" />Upload a file</Link></Button>
            <AddByLink type="vod" label="Paste a link" />
            <Button asChild variant="ghost"><Link href="/dashboard/media/upload?type=full_match">Tournament broadcast</Link></Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Clapperboard className="h-5 w-5" />Add a clip</CardTitle>
            <CardDescription>A short moment (or a highlight reel).</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild><Link href="/dashboard/media/upload?type=clip"><Upload className="mr-2 h-4 w-4" />Upload a file</Link></Button>
            <AddByLink type="clip" label="Paste a link" />
            <Button asChild variant="ghost"><Link href="/dashboard/studio">Clip a live stream</Link></Button>
          </CardContent>
        </Card>
      </div>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link2 className="h-3.5 w-3.5" />
        Links work from YouTube, Twitch, Kick and Mux (player.mux.com). Uploaded files go straight to MAJH's video host; any size up to 5 GB,
        playable in a minute or two.
      </p>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">VODs ({mine(vods as Row[] | null).length})</h2>
        <Table rows={mine(vods as Row[] | null)} kind="vod" />
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Clips ({mine(clips as Row[] | null).length})</h2>
        <Table rows={mine(clips as Row[] | null)} kind="clip" />
      </section>
    </div>
  )
}
