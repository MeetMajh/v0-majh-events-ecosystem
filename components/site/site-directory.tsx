"use client"

import Image from "next/image"
import Link from "next/link"
import { useMemo, useState } from "react"
import { Archive, Lock, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import type { DirPage, Section } from "@/lib/site-directory"

/* The page directory (migration 239): search, sections with their Guardian, and each section's archive (still open). */
type DirSection = Section & { pages: DirPage[]; archived: DirPage[] }

export function SiteDirectory({ sections, initialQuery, initialSection }: { sections: DirSection[]; initialQuery: string; initialSection: string | null }) {
  const [q, setQ] = useState(initialQuery)
  const [only, setOnly] = useState<string | null>(initialSection)
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (p: DirPage) => words.every((w) => `${p.title} ${p.description ?? ""} ${p.path}`.toLowerCase().includes(w))
    return sections
      .filter((s) => !only || s.key === only)
      .map((s) => ({ ...s, pages: s.pages.filter(hit), archived: s.archived.filter(hit) }))
      .filter((s) => s.pages.length + s.archived.length > 0)
  }, [sections, q, only])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Find a page: tournaments, wallet, stream, tickets..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a page" />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setOnly(null)} className={`rounded-full border px-3 py-1 text-xs ${!only ? "border-primary bg-primary/10" : ""}`}>All sections</button>
        {sections.map((s) => (
          <button key={s.key} type="button" onClick={() => setOnly(only === s.key ? null : s.key)}
            className={`rounded-full border px-3 py-1 text-xs ${only === s.key ? "border-primary bg-primary/10" : ""}`}>{s.label}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">Nothing matches &quot;{q}&quot;. Try another word, or ask a Guardian (bottom right).</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((s) => (
          <section key={s.key} id={s.key} className="scroll-mt-24 rounded-xl border p-4">
            <div className="mb-3 flex items-center gap-3">
              {s.guardian && <Image src={s.guardian.avatar} alt={s.guardian.name} width={44} height={44} className="rounded-full border bg-muted object-cover" />}
              <div className="min-w-0">
                <h2 className="font-semibold">{s.label}</h2>
                <p className="text-xs text-muted-foreground">{s.blurb}{s.guardian ? ` Looked after by ${s.guardian.name}.` : ""}</p>
              </div>
            </div>
            <ul className="divide-y">
              {s.pages.map((p) => <PageRow key={p.path} p={p} />)}
            </ul>
            {s.archived.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground"><Archive className="h-3 w-3" /> Archive ({s.archived.length}): older pages, still open</summary>
                <ul className="mt-1 divide-y opacity-80">{s.archived.map((p) => <PageRow key={p.path} p={p} />)}</ul>
              </details>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}

function PageRow({ p }: { p: DirPage }) {
  return (
    <li>
      <Link href={p.path} className="flex items-start gap-2 py-2 hover:bg-muted/50">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{p.title}</p>
          {p.description && <p className="text-xs text-muted-foreground">{p.description}</p>}
          {p.archived && p.archive_note && <p className="text-xs text-amber-600">{p.archive_note}</p>}
        </div>
        {p.signed_in && <Badge variant="outline" className="shrink-0 gap-1 text-[10px]"><Lock className="h-3 w-3" />Sign in</Badge>}
      </Link>
    </li>
  )
}
