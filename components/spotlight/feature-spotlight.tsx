"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { ArrowRight, ChevronLeft, ChevronRight, Newspaper, Sparkles } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { CameoStyles } from "@/components/guardians/guardian-cameo"
import { viewerKey, type Spotlight, type SpotlightNow } from "@/lib/spotlight"

/*
  Front-page spotlight (migration 240): this month's theme with its Guardian, rotating "Did you know" cards (this theme's, then two
  from elsewhere), and this week's article. Every view, click and read is counted once a day per viewer (spotlight_track).
*/
const ROTATE_MS = 7000

export function FeatureSpotlight({ initial }: { initial: SpotlightNow | null }) {
  const data = initial
  const cards: Spotlight[] = data ? [...data.spotlights, ...data.elsewhere] : []
  const [i, setI] = useState(0)
  const [paused, setPaused] = useState(false)
  const counted = useRef(new Set<string>())

  useEffect(() => {
    if (paused || cards.length < 2) return
    const t = setInterval(() => setI((x) => (x + 1) % cards.length), ROTATE_MS)
    return () => clearInterval(t)
  }, [paused, cards.length])

  const card = cards[i]
  useEffect(() => {
    if (!card || counted.current.has(card.key)) return
    counted.current.add(card.key)
    void createClient().rpc("spotlight_track", { p_key: card.key, p_kind: "view", p_viewer: viewerKey() })
  }, [card])

  if (!data?.theme || !card) return null
  const click = (key: string) => void createClient().rpc("spotlight_track", { p_key: key, p_kind: "click", p_viewer: viewerKey() })
  const g = card.guardian ?? data.theme.guardian
  const accent = g?.accent ?? "#6b21a8"

  return (
    <section className="border-b border-border bg-muted/20" aria-label="Did you know" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <CameoStyles />
      <div className="mx-auto grid max-w-7xl items-end gap-6 px-4 pt-8 md:grid-cols-[1fr_auto] md:pt-10">
        <div className="pb-8">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="h-3.5 w-3.5" /> {data.theme.month} on MAJH: {data.theme.label}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{data.theme.tagline}</p>
          <div key={card.key} className="majh-bubble mt-5 rounded-2xl border-2 bg-background p-5 shadow-sm" style={{ borderColor: accent }}>
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: accent }}>Did you know?</p>
            <h2 className="mt-1 text-xl font-bold md:text-2xl">{card.headline.replace(/^Did you know\s*/i, "").replace(/^./, (c) => c.toUpperCase())}</h2>
            <p className="mt-2 text-muted-foreground">{card.body}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Link href={card.cta_href} onClick={() => click(card.key)} className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-medium text-white" style={{ background: accent }}>
                {card.cta_label} <ArrowRight className="h-4 w-4" />
              </Link>
              {card.has_article && <Link href={`/spotlight/${card.key}`} onClick={() => click(card.key)} className="text-sm underline-offset-2 hover:underline">Read the story</Link>}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" aria-label="Previous" onClick={() => setI((x) => (x - 1 + cards.length) % cards.length)} className="rounded-full border p-1 hover:bg-muted"><ChevronLeft className="h-4 w-4" /></button>
            <div className="flex gap-1">
              {cards.map((c, j) => (
                <button key={c.key} type="button" aria-label={`Show ${c.headline}`} onClick={() => setI(j)}
                  className={`h-2 rounded-full transition-all ${j === i ? "w-6 bg-primary" : "w-2 bg-muted-foreground/30"}`} />
              ))}
            </div>
            <button type="button" aria-label="Next" onClick={() => setI((x) => (x + 1) % cards.length)} className="rounded-full border p-1 hover:bg-muted"><ChevronRight className="h-4 w-4" /></button>
            {data.article && (
              <Link href={`/spotlight/${data.article.key}`} className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                <Newspaper className="h-4 w-4" /> This week: {data.article.article_title}
              </Link>
            )}
          </div>
        </div>
        {g && (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={g.key + card.key} src={g.image} alt={g.name} className="majh-rise majh-idle mx-auto hidden h-72 w-auto self-end drop-shadow-xl md:block lg:h-80" />
        )}
      </div>
    </section>
  )
}
