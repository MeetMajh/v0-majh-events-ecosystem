"use client"

import { useEffect, useState } from "react"
import { Check, Copy, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/* The invite link for a friends room (migration 175): copy it or send it with the phone's share sheet. */
export function FriendInvite({ code, gameName, seatsLeft = 1 }: { code: string; gameName: string; seatsLeft?: number }) {
  const [url, setUrl] = useState(`/play/join/${code}`)
  const [copied, setCopied] = useState(false)
  const [canShare, setCanShare] = useState(false)

  useEffect(() => {
    setUrl(`${window.location.origin}/play/join/${code}`)
    setCanShare(typeof navigator.share === "function")
  }, [code])

  async function copy() {
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-primary/60 bg-primary/5 p-5">
      <p className="font-semibold">{seatsLeft > 1 ? `Send this link to your friends (${seatsLeft} seats left)` : "Send this link to your friend"}</p>
      <div className="flex flex-wrap gap-2">
        <Input readOnly value={url} className="min-w-0 flex-1 font-mono text-sm" onFocus={(e) => e.currentTarget.select()} />
        <Button variant="outline" onClick={copy}>
          {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
          {copied ? "Copied" : "Copy"}
        </Button>
        {canShare && (
          <Button
            onClick={() =>
              navigator.share({ title: `Play ${gameName} with me on MAJH`, text: `Join my ${gameName} room on MAJH:`, url }).catch(() => undefined)
            }
          >
            <Share2 className="mr-1 h-4 w-4" /> Share
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {seatsLeft > 1 ? `Up to ${seatsLeft} more players can join with this link.` : "One more player can join with this link."} It works
        for 24 hours; this page updates the moment someone arrives.
      </p>
    </div>
  )
}
