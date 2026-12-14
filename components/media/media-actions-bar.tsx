"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Bookmark, Eye, Heart, MessageCircle, Share2, ThumbsDown, ThumbsUp, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"
import {
  engageMedia, mediaReason, mediaState, shareMedia,
  type MediaCounts, type MediaMe, type MediaState,
} from "@/lib/media-engage"

/*
  Likes, dislikes, saves, shares and the comment count for one media item. Every click goes to
  public.media_engage and the bar shows the counts the database returns; other people's clicks
  arrive through Realtime (player_media is in the publication). Guests see a sign-in prompt with a
  link back to this page instead of a dead button.
*/

type Props = {
  mediaId: string
  title?: string
  layout?: "row" | "column"
  /** where the comment button goes; defaults to the watch page's comment box */
  commentsHref?: string
  onState?: (s: { counts: MediaCounts; me: MediaMe }) => void
}

export function MediaActionsBar({ mediaId, title, layout = "row", commentsHref, onState }: Props) {
  const { toast } = useToast()
  const pathname = usePathname()
  const [counts, setCounts] = useState<MediaCounts | null>(null)
  const [me, setMe] = useState<MediaMe | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState<string | null>(null)

  const apply = useCallback((s: MediaState) => {
    if (s.ok) {
      setCounts(s.counts); setMe(s.me); setUnavailable(null)
      onState?.({ counts: s.counts, me: s.me })
    } else if (["not_found", "private", "awaiting_review", "not_available"].includes(s.reason)) {
      setUnavailable(mediaReason(s.reason))
    }
    return s
  }, [onState])

  useEffect(() => {
    let live = true
    mediaState(mediaId).then((s) => { if (live) apply(s) })
    const supabase = createClient()
    const channel = supabase
      .channel(`media-${mediaId}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "player_media", filter: `id=eq.${mediaId}` },
        () => { mediaState(mediaId).then((s) => { if (live) apply(s) }) })
      .subscribe()
    return () => { live = false; supabase.removeChannel(channel) }
  }, [mediaId, apply])

  const signInHref = `/auth/login?next=${encodeURIComponent(pathname || `/media/${mediaId}`)}`

  async function act(action: "like" | "unlike" | "dislike" | "undislike" | "save" | "unsave") {
    if (!me?.signed_in) {
      toast({ title: "Sign in to do that", description: "Your likes and saves are kept on your account." })
      window.location.href = signInHref
      return
    }
    setBusy(action)
    const s = apply(await engageMedia(mediaId, action))
    setBusy(null)
    if (!s.ok) toast({ title: "Couldn't save that", description: mediaReason(s.reason), variant: "destructive" })
    else if (action === "save") toast({ title: "Saved", description: "Find it any time under Saved in the Media Hub." })
  }

  async function onShare() {
    setBusy("share")
    const { state, copied } = await shareMedia(mediaId, title)
    setBusy(null)
    if (state.ok) {
      apply(state)
      if (copied) toast({ title: "Link copied", description: "Paste it anywhere to share this video." })
    } else if (state.reason !== "cancelled") {
      toast({ title: "Couldn't share", description: mediaReason(state.reason), variant: "destructive" })
    }
  }

  if (unavailable) {
    return <p className="text-sm text-muted-foreground">{unavailable}</p>
  }

  const col = layout === "column"
  const base = col
    ? "flex flex-col items-center gap-1 text-white h-auto p-0 hover:bg-transparent"
    : "gap-1.5"
  const num = (n?: number) => (n ?? 0).toLocaleString()
  const spin = (k: string, icon: React.ReactNode) => (busy === k ? <Loader2 className={cn(col ? "h-7 w-7" : "h-4 w-4", "animate-spin")} /> : icon)

  const likeIcon = col
    ? <Heart className={cn("h-7 w-7", me?.liked && "fill-red-500 text-red-500")} />
    : <ThumbsUp className={cn("h-4 w-4", me?.liked && "fill-current")} />

  return (
    <div className={cn(col ? "flex flex-col items-center gap-5" : "flex flex-wrap items-center gap-2")}>
      {!col && (
        <span className="mr-2 flex items-center gap-1 text-sm text-muted-foreground">
          <Eye className="h-4 w-4" /> {num(counts?.views)} views
        </span>
      )}
      <Button
        variant={col ? "ghost" : me?.liked ? "secondary" : "outline"} size="sm" className={base}
        aria-pressed={!!me?.liked} title={me?.signed_in ? "Like" : "Sign in to like"}
        onClick={() => act(me?.liked ? "unlike" : "like")}
      >
        {spin(me?.liked ? "unlike" : "like", likeIcon)}
        <span className={col ? "text-xs" : ""}>{num(counts?.likes)}</span>
      </Button>
      {!col && (
        <Button
          variant={me?.disliked ? "secondary" : "outline"} size="sm" className={base}
          aria-pressed={!!me?.disliked} title={me?.signed_in ? "Dislike" : "Sign in to dislike"}
          onClick={() => act(me?.disliked ? "undislike" : "dislike")}
        >
          {spin(me?.disliked ? "undislike" : "dislike", <ThumbsDown className={cn("h-4 w-4", me?.disliked && "fill-current")} />)}
          {num(counts?.dislikes)}
        </Button>
      )}
      <Button variant={col ? "ghost" : "outline"} size="sm" className={base} asChild>
        <Link href={commentsHref ?? `/media/${mediaId}#comments`} title="Comments">
          <MessageCircle className={col ? "h-7 w-7" : "h-4 w-4"} />
          <span className={col ? "text-xs" : ""}>{num(counts?.comments)}</span>
        </Link>
      </Button>
      <Button
        variant={col ? "ghost" : me?.saved ? "secondary" : "outline"} size="sm" className={base}
        aria-pressed={!!me?.saved} title={me?.signed_in ? (me?.saved ? "Remove from saved" : "Save") : "Sign in to save"}
        onClick={() => act(me?.saved ? "unsave" : "save")}
      >
        {spin(me?.saved ? "unsave" : "save", <Bookmark className={cn(col ? "h-7 w-7" : "h-4 w-4", me?.saved && "fill-current")} />)}
        <span className={col ? "text-xs" : ""}>{col ? num(counts?.saves) : me?.saved ? "Saved" : "Save"}</span>
      </Button>
      <Button variant={col ? "ghost" : "outline"} size="sm" className={base} title="Share" onClick={onShare}>
        {spin("share", <Share2 className={col ? "h-7 w-7" : "h-4 w-4"} />)}
        <span className={col ? "text-xs" : ""}>{col ? num(counts?.shares) : `Share${counts?.shares ? ` · ${num(counts.shares)}` : ""}`}</span>
      </Button>
    </div>
  )
}
