"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { reasonText } from "@/lib/play/types"

/* Joins a friends room (public.friend_room_join) and goes into it. */
export function FriendRoomJoin({ code, signedIn, roomId }: { code: string; signedIn: boolean; roomId: string | null }) {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; room?: string; birthday?: boolean } | null>(null)
  const [dob, setDob] = useState("")

  if (!signedIn) {
    const next = encodeURIComponent(`/play/join/${code}`)
    return (
      <div className="flex flex-wrap gap-2">
        <Button asChild size="lg"><Link href={`/auth/login?next=${next}`}>Sign in to join</Link></Button>
        <Button asChild size="lg" variant="outline"><Link href={`/auth/sign-up?next=${next}`}>Create a free account</Link></Button>
      </div>
    )
  }
  if (roomId) {
    return <Button asChild size="lg"><Link href={`/play/room/${roomId}`}>Go to the room</Link></Button>
  }

  async function join() {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc("friend_room_join", { p_code: code })
    const r = data as { ok: boolean; reason?: string; room_id?: string } | null
    if (e || !r?.ok) {
      setError({
        text: r?.reason === "busy" ? "You're already in another room. Finish or leave it first." : reasonText(r?.reason),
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
    else await join()
  }

  return (
    <div className="space-y-3">
      <Button size="lg" onClick={join} disabled={busy}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Join the room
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
              <Button onClick={saveDob} disabled={!dob || busy}>Save and join</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
