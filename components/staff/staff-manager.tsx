"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"

type Person = { id: string; name: string; username: string | null }
type StaffRow = { user_id: string; role: "to" | "moderator"; name: string }

/* The organizer designates TOs (run the event) and moderators (tickets only) for one tournament. */
export function StaffManager({ tournamentId }: { tournamentId: string }) {
  const supabase = useMemo(() => createClient(), [])
  const [staff, setStaff] = useState<StaffRow[]>([])
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<Person[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from("tournament_staff").select("user_id, role").eq("tournament_id", tournamentId)
    const ids = (data ?? []).map((s) => s.user_id)
    const { data: people } = ids.length
      ? await supabase.from("profiles").select("id, display_name, username").in("id", ids)
      : { data: [] as { id: string; display_name: string | null; username: string | null }[] }
    const name = new Map((people ?? []).map((p) => [p.id, p.display_name?.trim() || p.username || "Player"]))
    setStaff((data ?? []).map((s) => ({ user_id: s.user_id, role: s.role as StaffRow["role"], name: name.get(s.user_id) ?? "Player" })))
  }, [supabase, tournamentId])

  useEffect(() => {
    void load()
  }, [load])

  async function search() {
    const { data, error } = await supabase.rpc("tournament_staff_lookup", { p_tournament: tournamentId, p_query: query })
    if (error) toast.error("Only the organizer can add staff.")
    setFound((data as Person[]) ?? [])
  }

  async function set(userId: string, role: "to" | "moderator" | "none") {
    setBusy(true)
    const { data, error } = await supabase.rpc("tournament_staff_set", { p_tournament: tournamentId, p_user: userId, p_role: role })
    if (error || !(data as { ok: boolean })?.ok) toast.error("Couldn't change staff.")
    else toast.success(role === "none" ? "Removed" : role === "to" ? "Added as TO" : "Added as moderator")
    await load()
    setBusy(false)
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          <strong className="text-foreground">TO</strong>: runs the event with you (rounds, results, rulings, round overrides,
          tickets). <strong className="text-foreground">Moderator</strong>: tickets and conduct only.
        </p>
      </div>
      <div className="space-y-2">
        {staff.length === 0 && <p className="text-sm text-muted-foreground">No staff yet.</p>}
        {staff.map((s) => (
          <div key={s.user_id} className="flex items-center justify-between rounded-md border p-2 text-sm">
            <span>
              {s.name} <Badge variant="outline">{s.role === "to" ? "TO" : "Moderator"}</Badge>
            </span>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => set(s.user_id, s.role === "to" ? "moderator" : "to")}>
                Make {s.role === "to" ? "moderator" : "TO"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => set(s.user_id, "none")}>
                Remove
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-2">
        <div className="flex gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username, display name or e-mail" onKeyDown={(e) => e.key === "Enter" && search()} />
          <Button variant="outline" onClick={search} disabled={query.trim().length < 3}>
            Find
          </Button>
        </div>
        {found.map((p) => (
          <div key={p.id} className="flex items-center justify-between rounded-md border p-2 text-sm">
            <span>
              {p.name}
              {p.username ? <span className="text-muted-foreground"> @{p.username}</span> : null}
            </span>
            <div className="flex gap-1">
              <Button size="sm" disabled={busy} onClick={() => set(p.id, "to")}>
                Add as TO
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => set(p.id, "moderator")}>
                Add as moderator
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
