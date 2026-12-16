"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Eye, EyeOff, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { HelpAnswer } from "@/components/help/help-answer"

type Article = { id: string; slug: string; category: string; question: string; answer: string; sort_order: number; published: boolean; updated_at: string }
type Draft = Omit<Article, "id" | "updated_at"> & { id?: string }

const blank: Draft = { slug: "", category: "", question: "", answer: "", sort_order: 100, published: true }
const slugify = (q: string) => q.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)

/* The FAQ editor: list by topic, add or edit with a live preview, publish/unpublish, delete. */
export function HelpEditor({ initial }: { initial: Article[] }) {
  const supabase = useMemo(() => createClient(), [])
  const [rows, setRows] = useState(initial)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const topics = useMemo(() => [...new Set(rows.map((r) => r.category))].sort(), [rows])

  async function reload() {
    const { data } = await supabase.from("help_articles")
      .select("id, slug, category, question, answer, sort_order, published, updated_at").order("category").order("sort_order").order("question")
    setRows(data ?? [])
  }

  async function save() {
    if (!draft) return
    const d = { ...draft, slug: draft.slug || slugify(draft.question), category: draft.category.trim(), question: draft.question.trim(), answer: draft.answer.trim() }
    if (!d.category || d.question.length < 5 || d.answer.length < 10) {
      toast.error("Give it a topic, a question (5+ characters) and an answer (10+ characters).")
      return
    }
    setSaving(true)
    const fields = { slug: d.slug, category: d.category, question: d.question, answer: d.answer, sort_order: d.sort_order, published: d.published }
    const { error } = d.id
      ? await supabase.from("help_articles").update(fields).eq("id", d.id)
      : await supabase.from("help_articles").insert(fields)
    setSaving(false)
    if (error) {
      toast.error(error.code === "23505" ? "Another answer already uses that link name; change the link name." : error.message)
      return
    }
    toast.success(d.published ? "Saved and live on /help." : "Saved as a draft (not on /help).")
    setDraft(null)
    await reload()
  }

  async function togglePublished(a: Article) {
    const { error } = await supabase.from("help_articles").update({ published: !a.published }).eq("id", a.id)
    if (error) toast.error(error.message)
    else await reload()
  }

  async function remove(a: Article) {
    if (!window.confirm(`Delete "${a.question}"? It disappears from /help and can't be brought back. (Unpublish instead to hide it.)`)) return
    const { error } = await supabase.from("help_articles").delete().eq("id", a.id)
    if (error) toast.error(error.message)
    else {
      toast.success("Deleted.")
      await reload()
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Help and FAQ</h1>
          <p className="text-sm text-muted-foreground">
            What you publish here appears on <Link href="/help" className="text-primary underline">/help</Link> straight away.
            {" "}{rows.filter((r) => r.published).length} published, {rows.filter((r) => !r.published).length} drafts.
          </p>
        </div>
        <Button onClick={() => setDraft({ ...blank, category: topics[0] ?? "" })}><Plus className="mr-2 h-4 w-4" />Add a question</Button>
      </div>

      {draft && (
        <div className="grid gap-4 rounded-lg border border-primary/40 p-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="q">Question</Label>
              <Input id="q" value={draft.question} maxLength={200} placeholder="How do I…?"
                onChange={(e) => setDraft({ ...draft, question: e.target.value, slug: draft.id ? draft.slug : slugify(e.target.value) })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cat">Topic</Label>
                <Input id="cat" list="help-topics" value={draft.category} placeholder="e.g. Streaming"
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })} />
                <datalist id="help-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist>
              </div>
              <div className="space-y-1">
                <Label htmlFor="order">Order in topic</Label>
                <Input id="order" type="number" value={draft.sort_order} onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) || 0 })} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="a">Answer</Label>
              <Textarea id="a" rows={10} value={draft.answer} onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
                placeholder={"1. Open [Play](/play) and pick your game.\n2. Press Join the queue.\nAny line can have a link: [label](/path)."} />
              <p className="text-xs text-muted-foreground">
                Start a line with &quot;1. &quot;, &quot;2. &quot;… for numbered steps. Links: [label](/page-on-majh) or [label](https://…).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="space-y-1">
                <Label htmlFor="slug">Link name</Label>
                <Input id="slug" value={draft.slug} className="h-8 w-56 font-mono text-xs" onChange={(e) => setDraft({ ...draft, slug: slugify(e.target.value) })} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={draft.published} onCheckedChange={(v) => setDraft({ ...draft, published: v })} />
                {draft.published ? "Published" : "Draft"}
              </label>
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
          <div className="space-y-2 rounded-lg bg-muted/40 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Preview · {draft.category || "Topic"}</p>
            <p className="font-medium">{draft.question || "Your question"}</p>
            <HelpAnswer text={draft.answer || "Your answer appears here."} />
            {draft.slug && <p className="text-xs text-muted-foreground">Link: /help#{draft.slug}</p>}
          </div>
        </div>
      )}

      {topics.map((t) => (
        <section key={t} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t}</h2>
          <div className="divide-y rounded-lg border">
            {rows.filter((r) => r.category === t).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="w-8 text-xs text-muted-foreground">{a.sort_order}</span>
                <Link href={`/help#${a.slug}`} className="min-w-0 flex-1 font-medium hover:underline">{a.question}</Link>
                {!a.published && <Badge variant="secondary">Draft</Badge>}
                <Button size="sm" variant="ghost" onClick={() => setDraft({ ...a })}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => togglePublished(a)}>
                  {a.published ? <><EyeOff className="mr-1 h-3.5 w-3.5" />Unpublish</> : <><Eye className="mr-1 h-3.5 w-3.5" />Publish</>}
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(a)}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
