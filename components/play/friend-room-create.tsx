"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Loader2, Video } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { reasonText } from "@/lib/play/types"

/* Makes the room (public.friend_room_create) and goes to it; the room page shows the invite link. */
export function FriendRoomCreate({ games }: { games: { id: string; name: string }[] }) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [game, setGame] = useState(games[0]?.id ?? "")
  const [format, setFormat] = useState("")
  const [size, setSize] = useState("2")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; room?: string; birthday?: boolean } | null>(null)
  const [dob, setDob] = useState("")

  async function create() {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc("friend_room_create", { p_game: game, p_format: format.trim() || null, p_players: Number(size) })
    const r = data as { ok: boolean; reason?: string; room_id?: string } | null
    if (e || !r?.ok) {
      setError({
        text: r?.reason === "busy" ? "You're already in a room. Finish or leave it first." : reasonText(r?.reason),
        room: r?.reason === "busy" ? r.room_id : undefined,
        birthday: r?.reason === "needs_birthday",
      })
      setBusy(false)
      return
    }
    router.push(`/play/room/${r.room_id}`)
  }

  async function saveDob() {
    setBusy(true)
    const { data } = await supabase.rpc("set_my_birthday", { p_date: dob })
    const r = data as { ok: boolean; reason?: string } | null
    setBusy(false)
    if (!r?.ok) setError({ text: reasonText(r?.reason), birthday: true })
    else await create()
  }

  return (
    <div className="space-y-4 rounded-lg border p-5">
      <div className="space-y-1">
        <Label>Game</Label>
        <Select value={game} onValueChange={setGame}>
          <SelectTrigger><SelectValue placeholder="Pick the game" /></SelectTrigger>
          <SelectContent>
            {games.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="format">Format (optional)</Label>
        <Input id="format" value={format} onChange={(e) => setFormat(e.target.value)} maxLength={40} placeholder="e.g. Commander, Standard, Pauper" />
      </div>
      <div className="space-y-1">
        <Label>Players</Label>
        <Select value={size} onValueChange={setSize}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="2">2 players (1v1)</SelectItem>
            <SelectItem value="3">3 players</SelectItem>
            <SelectItem value="4">4 players (e.g. a Commander pod)</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Everyone joins with the same link. You can start early once everyone who came is ready.</p>
      </div>
      <Button size="lg" onClick={create} disabled={!game || busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Video className="mr-2 h-4 w-4" />}
        Make my room and invite link
      </Button>
      {error && (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">{error.text}</p>
          {error.room && <Link href={`/play/room/${error.room}`} className="font-medium text-primary underline">Go to my room</Link>}
          {error.birthday && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="dob">Date of birth</Label>
                <Input id="dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="max-w-xs" />
              </div>
              <Button onClick={saveDob} disabled={!dob || busy}>Save and make the room</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
