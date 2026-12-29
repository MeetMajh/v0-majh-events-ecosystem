import Link from "next/link"
import { Newspaper } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import type { Spotlight } from "@/lib/spotlight"

export const dynamic = "force-dynamic"
export const metadata = { title: "Spotlight | MAJH EVENTS", description: "A new story every week about something MAJH can do for you." }

/* /spotlight: this week's story and every past one, by theme (migration 240). */
export default async function SpotlightIndex() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("spotlight_articles")
  const d = (data ?? { this_week: null, themes: [] }) as { this_week: string | null; themes: Array<{ key: string; label: string; tagline: string; articles: Spotlight[] }> }
  const week = d.themes.flatMap((t) => t.articles).find((a) => a.key === d.this_week)
  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-10">
      <div>
        <h1 className="text-3xl font-bold">Spotlight</h1>
        <p className="mt-1 text-muted-foreground">A new story every week about something MAJH can do for you.</p>
      </div>
      {week && (
        <Link href={`/spotlight/${week.key}`} className="flex items-center gap-5 rounded-2xl border-2 p-5 hover:bg-muted/40" style={{ borderColor: week.guardian?.accent ?? undefined }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {week.guardian && <img src={week.guardian.image} alt={week.guardian.name} className="h-32 w-auto" />}
          <div>
            <p className="flex items-center gap-1 text-xs font-semibold uppercase text-primary"><Newspaper className="h-3.5 w-3.5" /> This week</p>
            <h2 className="mt-1 text-2xl font-bold">{week.article_title}</h2>
            <p className="mt-1 text-muted-foreground">{week.body}</p>
          </div>
        </Link>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        {d.themes.map((t) => (
          <section key={t.key}>
            <h2 className="font-semibold">{t.label}</h2>
            <p className="text-xs text-muted-foreground">{t.tagline}</p>
            <ul className="mt-2 divide-y rounded-lg border">
              {t.articles.map((a) => (
                <li key={a.key}><Link href={`/spotlight/${a.key}`} className="block px-3 py-2 text-sm hover:bg-muted/50">{a.article_title}</Link></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
