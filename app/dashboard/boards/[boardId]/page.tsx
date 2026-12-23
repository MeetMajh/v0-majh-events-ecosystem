import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { BoardController } from "@/components/overlay/board-controller"
import type { BoardState } from "@/lib/overlay-boards"
import { siteUrl } from "@/lib/site-url"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Lower thirds | MAJH" }

/* /dashboard/boards/<id>: run a lower-third board from a phone or laptop (migration 203); sponsors on it (204). */
export default async function BoardPage({ params }: { params: Promise<{ boardId: string }> }) {
  const { boardId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=/dashboard/boards/${boardId}`)
  if (!/^[0-9a-f-]{36}$/i.test(boardId)) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Board not found" reason="That isn't a board link." backHref="/dashboard/boards" /></div>
  }
  const [{ data }, { data: formats }, { data: admin }] = await Promise.all([
    supabase.rpc("overlay_board_state", { p_board: boardId }),
    supabase.rpc("overlay_board_formats"),
    supabase.rpc("is_platform_admin"),
  ])
  const board = data as BoardState | null
  if (!board?.found) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="Board not found" reason="This lower-third board doesn't exist or was removed with its match." backHref="/dashboard/boards" /></div>
  }
  if (!board.can_write && !board.can_sponsor) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <AccessNotice title="You can't run this board"
          reason="Only the board's owner, the helpers they added, and the players and organisers of its match can change it. Ask the owner to add you as a helper."
          backHref="/dashboard/boards" action={{ href: `/overlay/board/${board.id}`, label: "See the overlay" }} />
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-6xl p-3 sm:p-6">
      <BoardController initial={board} formats={(formats as never[]) ?? []} origin={siteUrl()} isAdmin={admin === true} />
    </div>
  )
}
