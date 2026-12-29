"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import type { DirPage } from "@/lib/site-directory"

/* Pathways admin (migration 239): reach per page, and the page's directory entry (title, description, section, archived) through site_page_set. */
const REACH: Record<string, { label: string; tone: "default" | "secondary" | "destructive" | "outline"; help: string }> = {
  reachable: { label: "several ways in", tone: "secondary", help: "Linked from two or more places." },
  single_path: { label: "one way in", tone: "outline", help: "Only one place links here: if that page changes, this one is cut off (the directory still lists it)." },
  orphan: { label: "no link found", tone: "destructive", help: "No link to it was found in the code. It may be reached by a link built at run time; the directory lists it either way." },
  entry: { label: "entry page", tone: "secondary", help: "Opened from outside: home, sign-in, overlays, embeds, links sent by e-mail or QR." },
}

export function PathwaysAdmin({ pages, sections, summary }: { pages: DirPage[]; sections: Array<{ key: string; label: string }>; summary: Record<string, number> }) {
  const router = useRouter()
  const [filter, setFilter] = useState<string>("needs")
  const [q, setQ] = useState("")
  const [edit, setEdit] = useState<DirPage | null>(null)
  const list = useMemo(() => pages.filter((p) =>
    (filter === "all" || (filter === "needs" ? p.reach === "orphan" || p.reach === "single_path" : filter === "archived" ? p.archived : p.reach === filter))
    && `${p.path} ${p.title}`.toLowerCase().includes(q.toLowerCase())), [pages, filter, q])
  const label = (k: string) => sections.find((s) => s.key === k)?.label ?? k

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5 text-xs">
        {[["needs", `Needs a second way in (${(summary.orphan ?? 0) + (summary.single_path ?? 0)})`], ["orphan", `No link found (${summary.orphan ?? 0})`],
          ["single_path", `One way in (${summary.single_path ?? 0})`], ["reachable", `Several ways in (${summary.reachable ?? 0})`], ["entry", `Entry pages (${summary.entry ?? 0})`],
          ["archived", `Archived (${pages.filter((p) => p.archived).length})`], ["all", `All (${pages.length})`]].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1 ${filter === k ? "border-primary bg-primary/10" : ""}`}>{l}</button>
        ))}
        <Input className="h-7 w-56" placeholder="Filter by path or title" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter pages" />
      </div>
      <div className="overflow-x-auto rounded border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs"><tr><th className="p-2">Page</th><th className="p-2">Section</th><th className="p-2">Way in</th><th className="p-2">Linked from</th><th className="p-2" /></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.path} className="border-t align-top">
                <td className="p-2">
                  {p.dynamic ? <span className="font-medium">{p.title}</span> : <Link href={p.path} className="font-medium underline-offset-2 hover:underline">{p.title}</Link>}
                  <p className="font-mono text-[11px] text-muted-foreground">{p.path}</p>
                  {p.archived && <Badge variant="outline" className="mt-1 text-[10px]">archived{p.archive_note ? `: ${p.archive_note}` : ""}</Badge>}
                </td>
                <td className="p-2 text-xs">{label(p.section)}{p.in_nav ? " · in a menu" : ""}</td>
                <td className="p-2"><Badge variant={REACH[p.reach].tone} title={REACH[p.reach].help} className="text-[10px]">{REACH[p.reach].label}</Badge></td>
                <td className="p-2 text-[11px] text-muted-foreground">{p.sources.slice(0, 3).join(", ")}{p.inbound > 3 ? ` +${p.inbound - 3}` : ""}</td>
                <td className="p-2"><Button size="sm" variant="ghost" onClick={() => setEdit(p)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <EditPage page={edit} sections={sections} onDone={() => { setEdit(null); router.refresh() }} />}
    </div>
  )
}

function EditPage({ page, sections, onDone }: { page: DirPage; sections: Array<{ key: string; label: string }>; onDone: () => void }) {
  const [title, setTitle] = useState(page.title)
  const [description, setDescription] = useState(page.description ?? "")
  const [section, setSection] = useState(page.section)
  const [archived, setArchived] = useState(page.archived)
  const [note, setNote] = useState(page.archive_note ?? "")
  const [reason, setReason] = useState("")
  const [msg, setMsg] = useState<string | null>(null)
  async function save() {
    const { data } = await createClient().rpc("site_page_set", {
      p_path: page.path, p_reason: reason,
      p_values: { title, description, section, status: archived ? "archived" : "live", archive_note: archived ? note : "" },
    })
    const r = data as { ok: boolean; reason?: string } | null
    if (r?.ok) onDone()
    else setMsg(r?.reason === "reason_required" ? "Say why (a few words): every change is logged." : r?.reason ?? "That didn't save.")
  }
  return (
    <div className="space-y-2 rounded border border-primary p-3 text-sm">
      <p className="font-medium">Directory entry for <span className="font-mono">{page.path}</span></p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1"><span className="text-xs">Title</span><Input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="space-y-1"><span className="text-xs">Section</span>
          <select className="h-9 w-full rounded-md border bg-background px-2" value={section} onChange={(e) => setSection(e.target.value)}>
            {sections.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select></label>
        <label className="space-y-1 sm:col-span-2"><span className="text-xs">Description (one line people read in the directory)</span><Input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </div>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        Archived: listed in its section&apos;s archive and still open (never removed)</label>
      {archived && <Input placeholder="Note people see, e.g. 'Moved to VODs and clips'" value={note} onChange={(e) => setNote(e.target.value)} />}
      <Input placeholder="Why (logged)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="flex gap-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button></div>
      {msg && <p className="text-xs text-destructive">{msg}</p>}
    </div>
  )
}
