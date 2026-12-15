import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { FriendRoomCreate } from "@/components/play/friend-room-create"

export const dynamic = "force-dynamic"
export const metadata = { title: "Play a friend on camera" }

/*
  /play/friend: open a friends room (migration 175). Pick the game, get a link, send it; the friend opens it and you
  are both in a room with video, chat and result reporting. Webcam play, SpellTable-style, without leaving MAJH.
*/
export default async function FriendRoomPage() {
  const supabase = await createClient()
  const [{ data: { user } }, { data: games }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("games").select("id, name, category").eq("is_active", true).order("name"),
  ])
  // card and tabletop games first: they are the ones people play on camera
  const order = (c: string | null) => (c === "tcg" ? 0 : c === "tabletop" ? 1 : 2)
  const list = (games ?? []).slice().sort((a, b) => order(a.category) - order(b.category) || a.name.localeCompare(b.name))

  return (
    <div className="container mx-auto max-w-2xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">Play a friend on camera</h1>
        <p className="text-muted-foreground">
          Make a private room, send the link, and play with your webcams pointed at your boards: video, chat and the result,
          all on MAJH. Casual and unranked. 13+.{" "}
          <Link href="/play" className="underline">
            Or find a stranger in the queue
          </Link>
        </p>
      </div>
      {user ? (
        <FriendRoomCreate games={list.map((g) => ({ id: g.id as string, name: g.name as string }))} />
      ) : (
        <div className="rounded-lg border p-5">
          <p className="mb-3">Sign in to make a room.</p>
          <Link href={`/auth/login?next=${encodeURIComponent("/play/friend")}`} className="font-medium text-primary underline">
            Sign in
          </Link>
        </div>
      )}
    </div>
  )
}
