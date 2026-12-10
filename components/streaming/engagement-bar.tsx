"use client"

import Link from "next/link"
import { Eye, Heart, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useStreamEngagement } from "@/lib/streaming/use-engagement"
import type { StreamKind } from "@/lib/streaming/kinds"

/*
  Watching now / views / like button for one stream, live-updated (see useStreamEngagement).
  `track` = this page is playing the stream, so count this viewer.
*/
export function EngagementBar({
  kind,
  id,
  track,
  live,
  className,
}: {
  kind: StreamKind
  id: string
  track: boolean
  live: boolean
  className?: string
}) {
  const { stats, liked, signedIn, toggleLike, likeBusy, error } = useStreamEngagement(kind, id, { track })
  const fmt = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n)

  return (
    <div className={cn("flex flex-wrap items-center gap-3 text-sm", className)}>
      {live && (
        <span className="flex items-center gap-1 text-foreground" title="Watching now on MAJH">
          <Users className="h-4 w-4 text-red-500" />
          {fmt(stats.viewers_now)} watching
        </span>
      )}
      <span className="flex items-center gap-1 text-muted-foreground" title="Views on MAJH">
        <Eye className="h-4 w-4" />
        {fmt(stats.total_views)} {stats.total_views === 1 ? "view" : "views"}
      </span>
      {signedIn ? (
        <Button
          variant={liked ? "default" : "outline"}
          size="sm"
          onClick={() => void toggleLike()}
          disabled={likeBusy}
          aria-pressed={liked}
        >
          <Heart className={cn("mr-1 h-4 w-4", liked && "fill-current")} />
          {fmt(stats.likes)}
        </Button>
      ) : (
        <Button variant="outline" size="sm" asChild>
          <Link href="/auth/login">
            <Heart className="mr-1 h-4 w-4" />
            {fmt(stats.likes)}
          </Link>
        </Button>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  )
}
