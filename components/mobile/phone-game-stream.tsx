"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Check, Copy, Eye, EyeOff, Gamepad2, Loader2, Radio } from "lucide-react"
import { createStream, getMyStream } from "@/lib/go-live-actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { watchPath } from "@/lib/streaming/kinds"

/*
  "Stream a game I'm playing on this phone or tablet." Phone and tablet browsers can't capture the screen
  (getDisplayMedia isn't available on iOS Safari or Android browsers), so the game goes out through a streaming app
  that broadcasts the phone's screen to a custom RTMP server: MAJH's own ingest (the same as OBS, user_streams + Mux).
  This card makes the person's stream key if they have none and puts the server and key one tap away. The stream
  shows on /live as theirs, with views, likes and a saved replay, exactly like an OBS stream.
*/
type Stream = { id: string; title: string; status: string; rtmp_url: string; stream_key: string }

export function PhoneGameStream({ compact = false }: { compact?: boolean }) {
  const [stream, setStream] = useState<Stream | null>(null)
  const [loading, setLoading] = useState(true)
  const [making, setMaking] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [copied, setCopied] = useState<"url" | "key" | null>(null)
  const [signedOut, setSignedOut] = useState(false)

  useEffect(() => {
    getMyStream().then((r) => {
      if ("error" in r && r.error === "Unauthorized") setSignedOut(true)
      else setStream(((r as { data?: Stream | null }).data ?? null) as Stream | null)
      setLoading(false)
    })
  }, [])

  async function make() {
    setMaking(true)
    const r = await createStream({ title: "Mobile gameplay", description: "Streamed from my phone", is_public: true, allow_chat: true, allow_clips: true })
    setMaking(false)
    if ((r as { error?: string }).error) toast.error((r as { error: string }).error)
    else setStream((r as { data: Stream }).data)
  }

  async function copy(text: string, what: "url" | "key") {
    await navigator.clipboard.writeText(text)
    setCopied(what)
    setTimeout(() => setCopied(null), 1500)
  }

  if (signedOut) {
    return <p className="text-sm text-muted-foreground"><Link href="/auth/login?next=/go" className="text-primary underline">Sign in</Link> to get your stream key.</p>
  }

  return (
    <div className="space-y-3 text-sm">
      {!compact && (
        <p className="text-muted-foreground">
          Phone and tablet browsers can&apos;t record the screen, so a game on this device goes out through a free streaming app that
          broadcasts your screen (for example Streamlabs or PRISM Live Studio). It shows on MAJH as your stream, with views,
          likes and a saved replay.
        </p>
      )}
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : !stream ? (
        <Button onClick={make} disabled={making}>
          {making ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Radio className="mr-2 h-4 w-4" />}
          Make my stream key
        </Button>
      ) : (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>In the streaming app, add a destination: <span className="text-foreground">Custom RTMP</span>.</li>
            <li>Paste the server and the key below, then choose screen or game broadcasting.</li>
            <li>Start the broadcast, then open your game. Stop it in the app when you&apos;re done.</li>
          </ol>
          <div className="space-y-2">
            <label className="block text-xs text-muted-foreground">Server (RTMP URL)</label>
            <div className="flex gap-2">
              <Input readOnly value={stream.rtmp_url} className="h-9 font-mono text-xs" />
              <Button size="sm" variant="outline" onClick={() => copy(stream.rtmp_url, "url")}>
                {copied === "url" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
            {stream.rtmp_url.startsWith("rtmps://global-live.mux.com") && (
              <p className="text-xs text-muted-foreground">
                If the app won&apos;t accept an address starting with rtmps://, use{" "}
                <button type="button" className="font-mono text-primary underline" onClick={() => copy("rtmp://global-live.mux.com:5222/app", "url")}>
                  rtmp://global-live.mux.com:5222/app
                </button>{" "}(tap to copy) with the same key.
              </p>
            )}
            <label className="block text-xs text-muted-foreground">Stream key (keep it private)</label>
            <div className="flex gap-2">
              <Input readOnly type={showKey ? "text" : "password"} value={stream.stream_key} className="h-9 font-mono text-xs" />
              <Button size="sm" variant="ghost" onClick={() => setShowKey((s) => !s)} aria-label={showKey ? "Hide key" : "Show key"}>
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
              <Button size="sm" variant="outline" onClick={() => copy(stream.stream_key, "key")}>
                {copied === "key" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {stream.status === "live" ? (
              <Link href={watchPath("obs", stream.id)} className="flex items-center gap-1 font-semibold text-red-500"><Radio className="h-3.5 w-3.5" />You&apos;re live: watch</Link>
            ) : (
              <span className="flex items-center gap-1 text-muted-foreground"><Gamepad2 className="h-3.5 w-3.5" />Not live yet; it switches on by itself when the app connects.</span>
            )}
            <Link href="/dashboard/stream" className="text-primary underline">Title, game and key settings</Link>
          </div>
        </>
      )}
    </div>
  )
}
