import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { AccessNotice } from "@/components/access-notice"
import { SpotlightRead } from "@/components/spotlight/spotlight-read"
import { createClient } from "@/lib/supabase/server"
import type { Spotlight } from "@/lib/spotlight"

export const dynamic = "force-dynamic"

type Article = Spotlight & { article_body: string; theme_label: string; this_week: boolean }

async function load(key: string) {
  const supabase = await createClient()
  const { data } = await supabase.rpc("spotlight_article", { p_key: key })
  return data as Article | null
}

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const a = await load((await params).key)
  return { title: a ? `${a.article_title} | MAJH EVENTS` : "Spotlight | MAJH EVENTS", description: a?.body }
}

/* One spotlight story (migration 240). Plain paragraphs; the story ends at the thing it describes. */
export default async function SpotlightArticle({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const a = await load(key)
  if (!a) {
    return <div className="mx-auto max-w-2xl p-6"><AccessNotice title="That story isn't showing" reason="It may be resting while the feature it describes is switched off. Every other story is in Spotlight." backHref="/spotlight" /></div>
  }
  const accent = a.guardian?.accent ?? undefined
  return (
    <article className="mx-auto max-w-3xl px-4 py-10">
      <SpotlightRead spotlightKey={a.key} />
      <Link href="/spotlight" className="text-sm text-muted-foreground hover:underline">Spotlight</Link>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide" style={{ color: accent }}>{a.this_week ? "This week · " : ""}{a.theme_label}</p>
      <div className="mt-1 flex items-end gap-4">
        <h1 className="flex-1 text-3xl font-bold md:text-4xl">{a.article_title}</h1>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {a.guardian && <img src={a.guardian.image} alt={a.guardian.name} className="hidden h-40 w-auto sm:block" />}
      </div>
      <div className="mt-6 space-y-4 text-lg leading-relaxed">
        {a.article_body.split(/\n\s*\n/).map((p, i) => <p key={i}>{p}</p>)}
      </div>
      <div className="mt-8 rounded-2xl border-2 p-5" style={{ borderColor: accent }}>
        <p className="font-semibold">{a.headline}</p>
        <Link href={a.cta_href} className="mt-3 inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-medium text-white" style={{ background: accent ?? "#6b21a8" }}>
          {a.cta_label} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </article>
  )
}
