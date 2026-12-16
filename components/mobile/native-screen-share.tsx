"use client"

import { Loader2, MonitorUp, PictureInPicture2, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useNativeScreenShare } from "@/lib/native-screen"

/*
  "Share my screen" inside the MAJH app (iPhone, iPad, Android): shares the whole screen, games included, into this
  room (a Studio stream or a match room). Renders nothing in a normal browser.
*/
export function NativeScreenShare({ roomName, compact = false }: { roomName: string | null; compact?: boolean }) {
  const { available, sharing, busy, error, start, stop, floatNow } = useNativeScreenShare(roomName)
  if (!available || !roomName) return null
  return (
    <div className={compact ? "flex flex-wrap items-center gap-2" : "space-y-1"}>
      {sharing ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="destructive" onClick={() => void stop()}>
            <Square className="mr-2 h-4 w-4" />Stop sharing my screen
          </Button>
          <Button size="sm" variant="outline" onClick={() => void floatNow()}>
            <PictureInPicture2 className="mr-2 h-4 w-4" />Float MAJH over my game
          </Button>
        </div>
      ) : (
        <Button size="sm" onClick={() => void start()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MonitorUp className="mr-2 h-4 w-4" />}
          Share my screen
        </Button>
      )}
      {!compact && (
        <p className="text-xs text-muted-foreground">
          {sharing
            ? "Your screen is live here. Open your game: MAJH shrinks to a small window over it with the chat and who's here (Android). Stop with this button or the notification."
            : "Shares this phone's whole screen, games included. Your phone asks first."}
        </p>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
