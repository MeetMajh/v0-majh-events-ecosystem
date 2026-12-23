import Link from "next/link"
import { redirect } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { NewBoardForm } from "@/components/overlay/new-board-form"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Lower thirds | MAJH" }

type Row = { id: string; kind: string; title: string | null; status: string; format: string; game_number: number; updated_at: string; is_owner: boolean; seats: string | null }
const KIND: Record<string, string> = { standalone: "My table", tournament_match: "Tournament match", room: "Play room", stream_session: "Studio stream" }

/* /dashboard/boards: the lower-third boards this person runs (my_overlay_boards), and a new one for their own table. */
export default async function BoardsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/boards")
  const [{ data: rows }, { data: formats }] = await Promise.all([supabase.rpc("my_overlay_boards"), supabase.rpc("overlay_board_formats")])
  const boards = (rows as Row[] | null) ?? []
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Lower thirds</h1>
        <p className="text-sm text-muted-foreground">
          Live player bars for your stream: names, pictures, life totals, commanders, and sponsor logos. Run them from your phone at the table;
          OBS shows every change within a second. Feature matches get theirs from the tournament&apos;s production desk, and play rooms from the room.
        </p>
      </div>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">New board for your table</CardTitle>
          <CardDescription>For a stream of your own game: a commander pod, a 1 v 1, any game with a score.</CardDescription></CardHeader>
        <CardContent><NewBoardForm formats={(formats as never[]) ?? []} /></CardContent>
      </Card>
      <div className="space-y-2">
        {boards.length === 0 ? <p className="text-sm text-muted-foreground">You don&apos;t run any boards yet.</p> : boards.map((b) => (
          <Link key={b.id} href={`/dashboard/boards/${b.id}`} className="flex items-center justify-between gap-3 rounded-lg border p-3 hover:bg-muted/40">
            <div className="min-w-0">
              <p className="truncate font-medium">{b.title || b.seats || "Lower-third board"}</p>
              <p className="truncate text-xs text-muted-foreground">{KIND[b.kind] ?? b.kind} · {b.format} · Game {b.game_number}{b.title && b.seats ? ` · ${b.seats}` : ""}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              {!b.is_owner && <Badge variant="secondary">Helper</Badge>}
              {b.status === "archived" && <Badge variant="outline">Archived</Badge>}
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
