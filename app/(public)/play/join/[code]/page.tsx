import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { FriendRoomJoin } from "@/components/play/friend-room-join"
import { reasonText } from "@/lib/play/types"

export const dynamic = "force-dynamic"
export const metadata = { title: "Join a friend's room" }

type Invite = { ok: boolean; reason?: string; host_name?: string; host_avatar?: string | null; game?: string | null; state?: string; room_id?: string | null; players_in?: number; max_players?: number }

/* /play/join/<code>: a friend's invite (migration 175). Shows who invited you and to what, then joins with one click. */
export default async function JoinFriendRoom(props: { params: Promise<{ code: string }> }) {
  const { code } = await props.params
  const supabase = await createClient()
  const [{ data }, { data: { user } }] = await Promise.all([
    supabase.rpc("friend_room_invite", { p_code: code }),
    supabase.auth.getUser(),
  ])
  const inv = data as Invite | null

  if (!inv?.ok) {
    return (
      <div className="container mx-auto max-w-xl px-4 py-10">
        <AccessNotice title="Invite not found" reason={reasonText(inv?.reason ?? "not_found")} backHref="/play" backLabel="Back to Play" action={{ href: "/play/friend", label: "Make your own room" }} />
      </div>
    )
  }
  if (inv.state === "full" || inv.state === "closed" || inv.state === "expired") {
    return (
      <div className="container mx-auto max-w-xl px-4 py-10">
        <AccessNotice title="This room can't be joined" reason={reasonText(inv.state)} backHref="/play" backLabel="Back to Play" action={{ href: "/play/friend", label: "Make your own room" }} />
      </div>
    )
  }

  return (
    <div className="container mx-auto max-w-xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{inv.host_name} invited you to play{inv.game ? ` ${inv.game}` : ""}</h1>
        <p className="text-muted-foreground">
          A private friends room on MAJH{inv.max_players && inv.max_players > 2 ? ` for up to ${inv.max_players} players (${inv.players_in ?? 1} in so far)` : ""}:
          everyone turns on their camera, plays, chats and reports the result here. Casual and unranked.
        </p>
      </div>
      <FriendRoomJoin code={code} signedIn={!!user} roomId={inv.state === "yours" ? inv.room_id ?? null : null} />
    </div>
  )
}
