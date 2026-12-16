"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronDown, Link2, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { HelpAnswer } from "@/components/help/help-answer"

type Article = { slug: string; category: string; question: string; answer: string }

/* Search and topic filter over the published answers; an answer opens from its link (/help#slug). */
export function HelpCenter({ articles }: { articles: Article[] }) {
  const [q, setQ] = useState("")
  const [topic, setTopic] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    const slug = window.location.hash.slice(1)
    if (slug) {
      setOpen(slug)
      setTimeout(() => document.getElementById(slug)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50)
    }
  }, [])

  const topics = useMemo(() => [...new Set(articles.map((a) => a.category))], [articles])
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return articles.filter((a) =>
      (!topic || a.category === topic) &&
      words.every((w) => `${a.question} ${a.answer} ${a.category}`.toLowerCase().includes(w)))
  }, [articles, q, topic])

  const toggle = (slug: string) => {
    const next = open === slug ? null : slug
    setOpen(next)
    history.replaceState(null, "", next ? `#${next}` : window.location.pathname)
  }

  if (!articles.length) return <p className="text-muted-foreground">No answers have been published yet.</p>

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: stream from phone, join tournament, wallet…" className="pl-9" />
      </div>
      <div className="flex flex-wrap gap-2">
        {[null, ...topics].map((t) => (
          <button key={t ?? "all"} type="button" onClick={() => setTopic(t)}
            className={cn("rounded-full border px-3 py-1 text-xs font-medium transition",
              topic === t ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary/60")}>
            {t ?? "All topics"}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing matches &quot;{q}&quot;. Try fewer words.</p>
      ) : (
        <div className="divide-y rounded-lg border">
          {shown.map((a) => (
            <div key={a.slug} id={a.slug} className="scroll-mt-20">
              <button type="button" onClick={() => toggle(a.slug)} className="flex w-full items-center justify-between gap-3 p-4 text-left">
                <span>
                  <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{a.category}</span>
                  <span className="font-medium">{a.question}</span>
                </span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 transition", open === a.slug && "rotate-180")} />
              </button>
              {open === a.slug && (
                <div className="space-y-3 px-4 pb-4">
                  <HelpAnswer text={a.answer} />
                  <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void navigator.clipboard.writeText(`${window.location.origin}/help#${a.slug}`)}>
                    <Link2 className="h-3 w-3" /> Copy link to this answer
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
