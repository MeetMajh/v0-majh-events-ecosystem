"use client"

import { useState, useEffect, useRef } from "react"
import { useParams } from "next/navigation"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Users,
  MessageSquare,
  Heart,
  Share2,
  Scissors,
  Send,
  CircleDot,
  Gamepad2,
  AlertTriangle,
} from "lucide-react"
import Link from "next/link"
import { cn } from "@/lib/utils"
import type { StreamSession } from "@/lib/majh-studio-actions"
import { StreamViewer } from "@/components/streaming/stream-viewer"
import MuxPlayer from "@mux/mux-player-react"
import { EngagementBar } from "@/components/streaming/engagement-bar"
import { TipButton } from "@/components/tips/tip-form"
import { StreamSponsors } from "@/components/overlay/interactive"
import { StreamPredictions } from "@/components/overlay/predictions"
import { FollowButton } from "@/components/esports/follow-button"
import { createClient } from "@/lib/supabase/client"
import { watchUrl } from "@/lib/streaming/kinds"
import { toast } from "sonner"

const fetcher = (url: string) => fetch(url).then(res => res.json())

interface ChatMessage {
  id: string
  message: string
  created_at: string
  user: {
    id: string
    display_name: string
    avatar_url?: string
  }
}

export default function WatchStreamPage() {
  const params = useParams()
  const sessionId = params.sessionId as string
  
  const chatScrollRef = useRef<HTMLDivElement>(null)
  
  const [chatMessage, setChatMessage] = useState("")
  const [isSending, setIsSending] = useState(false)

  // Fetch stream data
  const { data: sessionData, error: fetchError } = useSWR<{ data?: StreamSession; error?: string }>(
    `/api/studio/watch/${sessionId}`,
    fetcher,
    { refreshInterval: 5000 }
  )

  // Fetch chat messages
  const { data: chatData, mutate: mutateChat } = useSWR<{ data: ChatMessage[] }>(
    `/api/studio/chat/${sessionId}`,
    fetcher,
    { refreshInterval: 2000 }
  )

  const session = sessionData?.data
  // The API answers errors with a JSON body, not an HTTP error, so treat that as "not found" too
  // instead of showing "Loading stream..." forever.
  const sessionError = fetchError || (sessionData && !sessionData.data ? sessionData.error || "not found" : null)
  const messages = chatData?.data || []

  // Views are counted by <EngagementBar track> (heartbeats to /api/watch/studio/<id>/view).
  const [myUserId, setMyUserId] = useState<string | undefined>(undefined)
  useEffect(() => {
    createClient()
      .auth.getUser()
      .then(({ data }) => setMyUserId(data.user?.id))
      .catch(() => undefined)
  }, [])

  // Auto-scroll chat
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
    }
  }, [messages])

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!chatMessage.trim() || isSending) return

    setIsSending(true)
    try {
      await fetch(`/api/studio/chat/${sessionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: chatMessage }),
      })
      setChatMessage("")
      mutateChat()
    } catch (err) {
      console.error("Failed to send message:", err)
    }
    setIsSending(false)
  }

  if (sessionError) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center">
            <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
            <h2 className="text-xl font-bold mb-2">Stream Not Found</h2>
            <p className="text-muted-foreground mb-4">
              This stream may have ended or doesn&apos;t exist.
            </p>
            <Button asChild>
              <Link href="/live">Browse Live Streams</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading stream...</div>
      </div>
    )
  }

  // `status` is the source of truth; `is_live` was never kept in step with it.
  const isLive = session.status === "live"

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto px-4 py-6">
        <div className="grid gap-6 lg:grid-cols-[1fr,380px]">
          {/* Main Video */}
          <div className="space-y-4">
            <Card className="overflow-hidden">
              <div className="aspect-video bg-black relative">
                {isLive ? (
                  <>
                    <StreamViewer sessionId={sessionId} />

                    {/* Live indicator */}
                    <div className="absolute top-4 left-4 z-20 flex items-center gap-2">
                      <Badge variant="destructive" className="font-bold">
                        <CircleDot className="h-3 w-3 mr-1 animate-pulse" />
                        LIVE
                      </Badge>
                    </div>

                  </>
                ) : session.mux_vod_playback_id ? (
                  // The recording (LiveKit egress -> Mux, saved by the Mux webhook).
                  <MuxPlayer
                    playbackId={session.mux_vod_playback_id}
                    streamType="on-demand"
                    metadata={{ video_id: session.id, video_title: session.title }}
                    className="absolute inset-0 h-full w-full"
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground text-center px-6">
                    <AlertTriangle className="h-16 w-16 mb-4 opacity-30" />
                    {session.status === "ended" &&
                    (session.recording_status === "recording" || session.recording_status === "processing") ? (
                      <>
                        <p className="text-lg font-medium">Replay processing</p>
                        <p className="text-sm">The recording will appear here in a few minutes.</p>
                      </>
                    ) : (
                      <>
                        <p className="text-lg font-medium">Stream Offline</p>
                        <p className="text-sm">
                          {session.status === "ended"
                            ? session.recording_status === "failed" || session.recording_status === "off"
                              ? `This stream has ended and was not recorded${session.recording_note ? ` (${session.recording_note})` : ""}.`
                              : "This stream has ended."
                            : "This stream hasn\u2019t started yet."}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </Card>

            {/* Stream Info */}
            <Card>
              <CardContent className="py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <Avatar className="h-12 w-12">
                      <AvatarImage src={session.host?.avatar_url} />
                      <AvatarFallback>
                        {session.host?.display_name?.charAt(0) || "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <h1 className="text-xl font-bold">{session.title}</h1>
                      <Link 
                        href={`/esports/players/${session.user_id}`}
                        className="text-sm text-muted-foreground hover:text-foreground"
                      >
                        {session.host?.display_name || "Anonymous"}
                      </Link>
                      {session.game && (
                        <div className="flex items-center gap-1 mt-1 text-sm text-muted-foreground">
                          <Gamepad2 className="h-3 w-3" />
                          {session.game.name}
                        </div>
                      )}
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    {session.user_id && session.user_id !== myUserId && (
                      <FollowButton
                        playerId={session.user_id}
                        playerName={session.host?.display_name}
                        currentUserId={myUserId}
                        variant="compact"
                      />
                    )}
                    {session.user_id && session.user_id !== myUserId && <TipButton recipientId={session.user_id} />}
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label="Copy link to this stream"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(watchUrl("studio", session.id))
                          .then(() => toast.success("Link copied"))
                          .catch(() => toast.error("Could not copy the link"))
                      }}
                    >
                      <Share2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <EngagementBar kind="studio" id={session.id} track={isLive} live={isLive} className="mt-4" />
                <StreamSponsors kind="studio" id={session.id} />
                <StreamPredictions kind="studio" id={session.id} />

                {session.description && (
                  <p className="mt-4 text-sm text-muted-foreground">
                    {session.description}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Chat Sidebar */}
          <div className="lg:h-[calc(100vh-8rem)]">
            <Card className="h-full flex flex-col">
              <CardHeader className="py-3 border-b">
                <CardTitle className="text-sm flex items-center gap-2">
                  <MessageSquare className="h-4 w-4" />
                  Stream Chat
                  {!session.allow_chat && (
                    <Badge variant="secondary" className="ml-auto">Disabled</Badge>
                  )}
                </CardTitle>
              </CardHeader>

              {session.allow_chat ? (
                <>
                  <ScrollArea className="flex-1 p-4" ref={chatScrollRef}>
                    <div className="space-y-3">
                      {messages.length === 0 ? (
                        <p className="text-sm text-muted-foreground text-center py-8">
                          No messages yet. Be the first to say hi!
                        </p>
                      ) : (
                        messages.map((msg) => (
                          <div key={msg.id} className="flex items-start gap-2">
                            <Avatar className="h-6 w-6">
                              <AvatarImage src={msg.user?.avatar_url} />
                              <AvatarFallback className="text-xs">
                                {msg.user?.display_name?.charAt(0) || "?"}
                              </AvatarFallback>
                            </Avatar>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium text-primary">
                                {msg.user?.display_name || "Anonymous"}
                              </span>
                              <span className="text-sm ml-2">{msg.message}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </ScrollArea>

                  <div className="p-4 border-t">
                    <form onSubmit={sendMessage} className="flex gap-2">
                      <Input
                        placeholder="Send a message..."
                        value={chatMessage}
                        onChange={(e) => setChatMessage(e.target.value)}
                        maxLength={500}
                        disabled={isSending}
                      />
                      <Button type="submit" size="icon" disabled={isSending || !chatMessage.trim()}>
                        <Send className="h-4 w-4" />
                      </Button>
                    </form>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center text-muted-foreground">
                  <div className="text-center">
                    <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    <p className="text-sm">Chat is disabled for this stream</p>
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
