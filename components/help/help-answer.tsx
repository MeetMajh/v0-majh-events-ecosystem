import Link from "next/link"
import { Fragment } from "react"

/*
  Renders a help answer (public.help_articles.answer) without ever running HTML from the database:
    - lines starting "1. ", "2. " ... become a numbered list
    - other lines become paragraphs
    - [label](/path) becomes a link on MAJH; [label](https://...) opens in a new tab; anything else stays text
*/
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g

function Inline({ text }: { text: string }) {
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(LINK)) {
    const [whole, label, href] = m
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    if (href.startsWith("/") && !href.startsWith("//")) {
      out.push(<Link key={at} href={href} className="font-medium text-primary underline underline-offset-2">{label}</Link>)
    } else if (/^https:\/\//.test(href)) {
      out.push(<a key={at} href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline underline-offset-2">{label}</a>)
    } else {
      out.push(whole)
    }
    last = at + whole.length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</>
}

export function HelpAnswer({ text }: { text: string }) {
  const blocks: ({ kind: "p"; text: string } | { kind: "ol"; items: string[] })[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line) continue
    const step = line.match(/^\d+\.\s+(.*)$/)
    const prev = blocks[blocks.length - 1]
    if (step) {
      if (prev?.kind === "ol") prev.items.push(step[1])
      else blocks.push({ kind: "ol", items: [step[1]] })
    } else {
      blocks.push({ kind: "p", text: line })
    }
  }
  return (
    <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">
      {blocks.map((b, i) =>
        b.kind === "ol" ? (
          <ol key={i} className="list-decimal space-y-1 pl-5">
            {b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}
          </ol>
        ) : (
          <p key={i}><Inline text={b.text} /></p>
        ),
      )}
    </div>
  )
}

/** Every internal link in an answer, so the editor can warn about one that doesn't exist. */
export function answerLinks(text: string): string[] {
  return [...text.matchAll(LINK)].map((m) => m[2])
}
