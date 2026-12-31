"use client"

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import MuxPlayer from "@mux/mux-player-react"
import { AlertTriangle, CircleDot, Gamepad2, Share2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { EngagementBar } from "@/components/streaming/engagement-bar"
import { TipButton } from "@/components/tips/tip-form"
import { StreamSponsors } from "@/components/overlay/interactive"
import { StreamPredictions } from "@/components/overlay/predictions"
import { FollowButton } from "@/components/esports/follow-button"
import { createClient } from "@/lib/supabase/client"
import { watchUrl } from "@/lib/streaming/kinds"

/*
  /watch/live/<id> — an OBS (or any encoder) stream sent to Mux (public.user_streams).

  Plays the live stream with Mux Player; follows the stream's row over Realtime, so the page
  flips to "ended" (with a link to the replay once Mux has it) the moment the webhook marks it
  idle. Views and likes: <EngagementBar>.
*/

type ObsStream = {
  id: string
  user_id: string
  title: string | null
  description: string | null
  status: string
  started_at: string | null
  mux_playback_id: string | null
  mux_vod_playback_id: string | null
  game_id: string | null
}

const COLUMNS = "id, user_id, title, description, status, started_at, mux_playback_id, mux_vod_playback_id, game_id"

export default function ObsLivePage() {
  const { id } = useParams<{ id: string }>()
  const [stream, setStream] = useState<ObsStream | null>(null)
  const [streamer, setStreamer] = useState<{ display_name: string | null; avatar_url: string | null } | null>(null)
  const [game, setGame] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [myUserId, setMyUserId] = useState<string | undefined>()

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false
    supabase.auth.getUser().then(({ data }) => !cancelled && setMyUserId(data.user?.id)).catch(() => undefined)
    ;(async () => {
      const { data } = await supabase.from("user_streams").select(COLUMNS).eq("id", id).maybeSingle()
      if (cancelled) return
      if (!data) {
        setMissing(true)
        return
      }
      setStream(data as ObsStream)
      const [{ data: p }, { data: g }] = await Promise.all([
        supabase.from("profiles").select("display_name, avatar_url").eq("id", data.user_id).maybeSingle(),
        data.game_id
          ? supabase.from("games").select("name").eq("id", data.game_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ])
      if (!cancelled) {
        setStreamer(p ?? null)
        setGame((g as { name?: string } | null)?.name ?? null)
      }
    })()

    const channel = supabase
      .channel(`obs-stream:${id}-${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "user_streams", filter: `id=eq.${id}` }, (payload) => {
        const row = payload.new as Partial<ObsStream>
        setStream((s) => (s ? { ...s, ...row } : s))
      })
      .subscribe()
    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
    }
  }, [id])

  if (missing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center">
            <AlertTriangle className="mx-auto mb-4 h-12 w-12 text-destructive" />
            <h2 className="mb-2 text-xl font-bold">Stream not found</h2>
            <p className="mb-4 text-muted-foreground">It may be private or no longer exist.</p>
            <Button asChild>
              <Link href="/live">Browse live streams</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }
  if (!stream) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="animate-pulse text-muted-foreground">Loading stream…</p>
      </div>
    )
  }

  const live = stream.status === "live" && !!stream.mux_playback_id
  const name = streamer?.display_name || "MAJH Creator"

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto space-y-4 px-4 py-6">
        <Card className="overflow-hidden">
          <div className="relative aspect-video bg-black">
            {live ? (
              <>
                <MuxPlayer
                  playbackId={stream.mux_playback_id!}
                  streamType="ll-live"
                  autoPlay="muted"
                  className="h-full w-full"
                  metadata={{ video_id: stream.id, video_title: stream.title ?? "Live stream", viewer_user_id: myUserId ?? "guest" }}
                />
                <Badge variant="destructive" className="absolute left-4 top-4 z-10 font-bold">
                  <CircleDot className="mr-1 h-3 w-3 animate-pulse" />
                  LIVE
                </Badge>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground">
                <AlertTriangle className="h-12 w-12 opacity-30" />
                <p className="text-lg font-medium">{stream.status === "ended" ? "This stream has ended" : "Not live yet"}</p>
                {stream.status === "ended" && stream.mux_vod_playback_id && (
                  <Button asChild>
                    <Link href={`/watch/vod/${stream.id}`}>Watch the replay</Link>
                  </Button>
                )}
                {stream.status === "ended" && !stream.mux_vod_playback_id && (
                  <p className="text-sm">The replay appears here a few minutes after the stream ends.</p>
                )}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardContent className="space-y-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <Avatar className="h-12 w-12">
                  <AvatarImage src={streamer?.avatar_url ?? undefined} />
                  <AvatarFallback>{name.charAt(0)}</AvatarFallback>
                </Avatar>
                <div>
                  <h1 className="text-xl font-bold">{stream.title || `${name}'s stream`}</h1>
                  <Link href={`/esports/players/${stream.user_id}`} className="text-sm text-muted-foreground hover:text-foreground">
                    {name}
                  </Link>
                  {game && (
                    <div className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                      <Gamepad2 className="h-3 w-3" />
                      {game}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {stream.user_id !== myUserId && (
                  <FollowButton playerId={stream.user_id} playerName={name} currentUserId={myUserId} variant="compact" />
                )}
                {stream.user_id !== myUserId && <TipButton recipientId={stream.user_id} />}
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Copy link to this stream"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(watchUrl("obs", stream.id))
                      .then(() => toast.success("Link copied"))
                      .catch(() => toast.error("Could not copy the link"))
                  }
                >
                  <Share2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <EngagementBar kind="obs" id={stream.id} track={live} live={live} />
            <StreamSponsors kind="obs" id={stream.id} />
            <StreamPredictions kind="obs" id={stream.id} />
            {stream.description && <p className="text-sm text-muted-foreground">{stream.description}</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
