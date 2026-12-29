"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Send, ThumbsDown, ThumbsUp, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { usePipMode } from "@/lib/native-screen"
import { Button } from "@/components/ui/button"

/*
  The Guardians on every page (migration 192): a Lion button that opens a panel where the four Guardians help.
  Everything here is deterministic: the panel's buttons come from the skill rows (guardian_boot), and typed messages go to
  POST /api/guardians, which matches them to the same rows. No language model; nothing changes without a Confirm.
  Deployment key: the MAJH site's own row in core.guardian_deployments.
*/
const SITE_KEY = "pk_majh_site"
export const GUARDIAN_HIDE = [/^\/overlay\//, /^\/studio\/camera\//, /^\/auth\//, /^\/embed\//]

type Guardian = { key: string; name: string; title: string; greeting: string; accent: string; avatar: string; art?: { thinking?: string };
  menu: Array<{ key: string; title: string; description: string; kind: string; href: string | null; sign_in: boolean }> }
type Option = { label: string; value: string; hint?: string }
type Reply = {
  guardian: string; kind: string; text: string; options?: Option[]; actions?: Array<{ label: string; href: string }>
  articles?: Array<{ slug: string; question: string; answer: string }>; confirm?: { token: string; label: string }
  reference?: string; log_id?: number; ok?: boolean
}
type Line = { from: "me" | "guardian"; text: string; reply?: Reply; rated?: number }

function sessionId(store: string): string {
  try {
    let id = localStorage.getItem(store)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(store, id) }
    return id
  } catch { return crypto.randomUUID() }
}

/*
  Embedded use (migration 198): a store's website frames /embed/store/<slug>, which renders <GuardianDock embedded
  deploymentKey="pk_store_..." host="https://www.thestore.com" />. The host page must be on that deployment's allowed list;
  links open on majhevents.com in a new tab, and anything that touches an account asks for sign-in there.
*/
export function GuardianDock({ deploymentKey, embedded = false, host }: { deploymentKey?: string; embedded?: boolean; host?: string } = {}) {
  const KEY = deploymentKey ?? SITE_KEY
  const SESSION_STORE = KEY === SITE_KEY ? "majh:guardian:session" : `majh:guardian:session:${KEY}`
  const LINES_STORE = KEY === SITE_KEY ? "majh:guardian:lines" : `majh:guardian:lines:${KEY}`
  const path = usePathname() ?? "/"
  const pip = usePipMode()
  const [open, setOpen] = useState(embedded)
  const [guardians, setGuardians] = useState<Guardian[]>([])
  const [current, setCurrent] = useState("lion")
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const session = useRef<string>("")
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    session.current = sessionId(SESSION_STORE)
    try { const saved = sessionStorage.getItem(LINES_STORE); if (saved) setLines(JSON.parse(saved)) } catch { /* first visit */ }
  }, [SESSION_STORE, LINES_STORE])
  useEffect(() => {
    try { sessionStorage.setItem(LINES_STORE, JSON.stringify(lines.slice(-40))) } catch { /* storage off */ }
    bottom.current?.scrollIntoView({ block: "end" })
  }, [lines])

  const boot = useCallback(async () => {
    const { data, error } = await createClient().rpc("guardian_boot", { p_key: KEY, p_origin: host ?? window.location.origin })
    const b = data as { ok: boolean; guardians?: Guardian[] } | null
    if (error || !b?.ok) { setProblem("The Guardians aren't set up for this address yet."); return }
    setGuardians(b.guardians ?? [])
  }, [KEY, host])
  useEffect(() => { if (open && !guardians.length) void boot() }, [open, guardians.length, boot])

  const g = guardians.find((x) => x.key === current) ?? guardians[0]
  const byKey = (k: string) => guardians.find((x) => x.key === k)

  async function send(input: Record<string, unknown>, echo?: string) {
    if (busy) return
    if (echo) setLines((l) => [...l, { from: "me", text: echo }])
    setBusy(true)
    try {
      const r = await fetch("/api/guardians", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: KEY, session: session.current, page: path, input, host }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.reply) throw new Error(j.error ?? "No answer")
      if (j.session && j.session !== session.current) { session.current = j.session; try { localStorage.setItem("majh:guardian:session", j.session) } catch { /* ok */ } }
      setCurrent(j.reply.guardian)
      setLines((l) => [...l, { from: "guardian", text: j.reply.text, reply: j.reply }])
    } catch (err) {
      setLines((l) => [...l, { from: "guardian", text: `I couldn't reach the server (${err instanceof Error ? err.message : "error"}). Check your connection and try again.` }])
    } finally {
      setBusy(false)
    }
  }

  async function rate(i: number, logId: number, value: number) {
    setLines((l) => l.map((x, j) => (j === i ? { ...x, rated: value } : x)))
    await fetch("/api/guardians", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: KEY, session: session.current, thumbs: { log: logId, value }, host }) }).catch(() => undefined)
  }

  // other parts of the page (a Guardian cameo, a spotlight) open the Guardians with a skill: window event "majh:guardian" { skill, label }
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (embedded) return
    const onAsk = (e: Event) => {
      const d = (e as CustomEvent<{ skill?: string; label?: string }>).detail ?? {}
      setOpen(true)
      if (d.skill) void sendRef.current({ type: "skill", key: d.skill }, d.label)
    }
    window.addEventListener("majh:guardian", onAsk)
    return () => window.removeEventListener("majh:guardian", onAsk)
  }, [embedded])

  function switchTo(key: string) {
    send({ type: "skill", key: key === "lion" ? "lion.tour" : `lion.meet_${key}` }, byKey(key)?.name)
  }

  if (!embedded && (GUARDIAN_HIDE.some((r) => r.test(path)) || pip)) return null
  const linkProps = embedded ? { target: "_blank", rel: "noreferrer" } : {}

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="Ask the MAJH Guardians"
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 h-14 w-14 overflow-hidden rounded-full border-2 border-amber-400 shadow-lg transition hover:scale-105 lg:bottom-6"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/guardians/lion.png" alt="" className="h-full w-full object-cover" />
        </button>
      )}
      {open && (
        <div role="dialog" aria-label="MAJH Guardians"
          className={embedded ? "flex h-full flex-col overflow-hidden bg-background" : "fixed inset-x-2 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[55] flex max-h-[calc(100dvh-7rem)] flex-col overflow-hidden rounded-xl border bg-background shadow-2xl md:inset-x-auto md:right-6 md:w-[380px] lg:bottom-6"}>
          <div className="flex items-center gap-3 border-b px-3 py-2" style={{ borderBottomColor: g?.accent }}>
            {g && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={busy && g.art?.thinking ? g.art.thinking : g.avatar} alt="" className="h-10 w-10 rounded-full border-2 object-cover" style={{ borderColor: g.accent }} />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{g?.name ?? "MAJH Guardians"}</p>
              <p className="truncate text-xs text-muted-foreground">{g?.title ?? "Loading…"}</p>
            </div>
            {!embedded && <button onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 hover:bg-muted"><X className="h-4 w-4" /></button>}
          </div>
          <div className="flex gap-2 border-b px-3 py-2">
            {guardians.map((x) => (
              <button key={x.key} onClick={() => switchTo(x.key)} disabled={busy} title={`${x.name}: ${x.title}`}
                className={`h-8 w-8 overflow-hidden rounded-full border-2 ${x.key === current ? "" : "opacity-60"}`} style={{ borderColor: x.accent }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={x.avatar} alt={x.name} className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {problem && <p className="text-destructive">{problem}</p>}
            {lines.length === 0 && g && (
              <GuardianLine guardian={g} text={g.greeting}>
                <div className="mt-2 flex flex-wrap gap-1">
                  {g.menu.map((m) => (
                    <Button key={m.key} size="sm" variant="outline" className="h-auto whitespace-normal py-1 text-left" disabled={busy}
                      onClick={() => send({ type: "skill", key: m.key }, m.title)}>{m.title}</Button>
                  ))}
                </div>
              </GuardianLine>
            )}
            {lines.map((line, i) => line.from === "me" ? (
              <p key={i} className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 text-primary-foreground">{line.text}</p>
            ) : (
              <GuardianLine key={i} guardian={byKey(line.reply?.guardian ?? current) ?? g} text={line.text}>
                {line.reply?.articles?.map((a) => (
                  <Link key={a.slug} href={`/help#${a.slug}`} {...linkProps} className="mt-2 block rounded border p-2 hover:bg-muted">
                    <span className="font-medium">{a.question}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{a.answer.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").slice(0, 160)}…</span>
                  </Link>
                ))}
                {line.reply?.confirm && i === lines.length - 1 && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => send({ type: "confirm", token: line.reply!.confirm!.token }, "Confirm")}>Confirm</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => send({ type: "cancel" }, "Cancel")}>Cancel</Button>
                  </div>
                )}
                {line.reply?.options && !line.reply.confirm && i === lines.length - 1 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {line.reply.options.map((o) => (
                      <Button key={o.value} size="sm" variant="outline" className="h-auto whitespace-normal py-1 text-left" disabled={busy} title={o.hint}
                        onClick={() => send({ type: "pick", value: o.value }, o.label)}>{o.label}</Button>
                    ))}
                  </div>
                )}
                {!!line.reply?.actions?.length && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {line.reply.actions.map((a) => (
                      <Button key={a.href} asChild size="sm" variant="secondary"><Link href={a.href} {...linkProps} onClick={() => { if (!embedded) setOpen(false) }}>{a.label}</Link></Button>
                    ))}
                  </div>
                )}
                {line.reply?.log_id && (
                  <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    {line.rated ? <span>Thanks for the feedback.</span> : (<>
                      <span>Helpful?</span>
                      <button aria-label="Helpful" className="rounded p-1 hover:bg-muted" onClick={() => rate(i, line.reply!.log_id!, 1)}><ThumbsUp className="h-3 w-3" /></button>
                      <button aria-label="Not helpful" className="rounded p-1 hover:bg-muted" onClick={() => rate(i, line.reply!.log_id!, -1)}><ThumbsDown className="h-3 w-3" /></button>
                    </>)}
                  </div>
                )}
              </GuardianLine>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {g?.art?.thinking && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.art.thinking} alt="" className="h-7 w-7 animate-pulse rounded-full border object-cover" style={{ borderColor: g.accent }} />
                )}
                <span>{g ? `${g.name} is thinking…` : "…"}</span>
              </div>
            )}
            <div ref={bottom} />
          </div>
          <form className="flex gap-2 border-t p-2" onSubmit={(e) => {
            e.preventDefault()
            const t = text.trim()
            if (!t) return
            setText("")
            void send({ type: "message", text: t }, t)
          }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Ask, or type /menu"
              aria-label="Message" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
            <Button type="submit" size="icon" disabled={busy || !text.trim()} aria-label="Send"><Send className="h-4 w-4" /></Button>
          </form>
          <p className="px-3 pb-2 text-[10px] text-muted-foreground">
            The Guardians follow set steps and never change anything without your Confirm. Conversations are kept 90 days to improve answers.{" "}
            <Link href="/help#guardians" {...linkProps} className="underline">How this works</Link>
          </p>
        </div>
      )}
    </>
  )
}

function GuardianLine({ guardian, text, children }: { guardian?: Guardian; text: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      {guardian && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={guardian.avatar} alt={guardian.name} className="mt-1 h-7 w-7 shrink-0 rounded-full border object-cover" style={{ borderColor: guardian.accent }} />
      )}
      <div className="min-w-0 max-w-[85%] rounded-lg bg-muted px-3 py-2">
        <p className="whitespace-pre-wrap">{text}</p>
        {children}
      </div>
    </div>
  )
}
