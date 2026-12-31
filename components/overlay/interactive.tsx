"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { usePlacementAirTime, type BoardPlacement } from "@/lib/overlay-boards"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

/*
  Interactive overlays (migrations 249 and 251). Free only: polls, predictions and sponsor drops, never money.
  - <OverlayInteractive> on the OBS source (/overlay/board/<id>): the current poll or prediction and the live drop.
  - <InteractiveControls> on the board's controller: open, close, resolve and cancel; launch and end a drop.
  - <StreamSponsors> on watch pages: the stream's sponsors as clickable cards (their views here are the verified impressions paid
    orders settle on), the live drop, and polls to vote in.
  - <TournamentSponsors> on a tournament's public page: the event night's sponsors, the same way.
  Every sponsor that isn't MAJH promoting itself carries its disclosure label ("Paid partnership" / "Sponsor", rows in platform_config).
*/

export type Poll = { id: string; board_id: string; kind: "poll" | "prediction"; question: string; options: string[]; status: "open" | "closed" | "resolved"
  opens_at: string; closes_at: string; correct_index: number | null; counts: number[]; total: number; mine: number | null }
export type LivePlacement = BoardPlacement & { disclosure: string | null; has_link?: boolean }
export type Drop = LivePlacement & { drop_id: string; board_id: string; drop_headline: string | null; starts_at: string; ends_at: string }

const REASON: Record<string, string> = {
  sign_in: "Sign in to take part.", switched_off: "Interactive overlays are switched off right now.", not_allowed: "Only this board's owner and helpers can do that.",
  bad_question: "Write a question of 3 to 140 characters.", bad_options: "Give 2 to 6 answers.", bad_seconds: "Pick a length that's allowed.",
  poll_running: "A poll is already open on this board. Close it first.", poll_closed: "Voting has closed.", bad_option: "Pick one of the answers.",
  prediction_locked: "Predictions are locked in once made.", not_a_prediction: "Only predictions have a right answer.", already_resolved: "That's already settled.",
  not_on_this_board: "That sponsor isn't on this board.", placement_not_live: "That sponsor placement isn't running.", too_long: "Keep the headline to 90 characters.",
}
const say = (r: unknown) => (typeof r === "string" && REASON[r]) || "That didn't work. Try again."
async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await createClient().rpc(fn, args)
  if (error) return { ok: false, error: "The server didn't accept that. Refresh and try again." }
  const d = (data ?? {}) as { ok?: boolean; reason?: string }
  return d.ok === false ? { ok: false, error: say(d.reason) } : { ok: true, error: undefined as string | undefined }
}

function useCountdown(until: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (!until) return null
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

function useLive<T>(key: string | null, load: () => Promise<T | null>, tables: Array<{ table: string; filter?: string }>, everyMs: number) {
  const [data, setData] = useState<T | null>(null)
  const run = useCallback(async () => { const d = await load(); setData(d) }, [load])
  useEffect(() => {
    if (!key) return
    run()
    const supabase = createClient()
    let ch = supabase.channel(`interactive-${key}-${Math.random().toString(36).slice(2, 8)}`)
    for (const t of tables) ch = ch.on("postgres_changes", { event: "*", schema: "public", table: t.table, ...(t.filter ? { filter: t.filter } : {}) }, () => run())
    ch.subscribe()
    const iv = setInterval(run, everyMs)
    return () => { clearInterval(iv); supabase.removeChannel(ch) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, run])
  return { data, reload: run }
}

export function useBoardInteractive(boardId: string | null) {
  const load = useCallback(async () => {
    if (!boardId) return null
    const { data } = await createClient().rpc("board_interactive", { p_board: boardId })
    return data as { running: boolean; poll: Poll | null; drop: Drop | null } | null
  }, [boardId])
  return useLive(boardId, load, boardId ? [{ table: "overlay_polls", filter: `board_id=eq.${boardId}` }, { table: "overlay_drops", filter: `board_id=eq.${boardId}` }] : [], 5000)
}

export function Disclosure({ label, className }: { label: string | null | undefined; className?: string }) {
  if (!label) return null
  return <span className={cn("rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black", className)}>{label}</span>
}

/* ------------------------------------------------------------------ OBS overlay */
function PollBars({ poll, large }: { poll: Poll; large?: boolean }) {
  const max = Math.max(1, ...poll.counts)
  return (
    <div className="space-y-1.5">
      {poll.options.map((opt, i) => {
        const pctv = poll.total ? Math.round((poll.counts[i] / poll.total) * 100) : 0
        const right = poll.status === "resolved" && poll.correct_index === i
        return (
          <div key={i} className={cn("relative overflow-hidden rounded-md bg-white/10", large ? "h-9" : "h-7")}>
            <div className={cn("absolute inset-y-0 left-0 transition-all duration-500", right ? "bg-green-500/80" : "bg-violet-500/70")} style={{ width: `${(poll.counts[i] / max) * 100}%` }} />
            <div className={cn("relative flex h-full items-center justify-between px-3 font-semibold", large ? "text-lg" : "text-sm")}>
              <span>{right ? "✓ " : ""}{opt}</span><span className="tabular-nums">{pctv}%</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function OverlayInteractive({ boardId }: { boardId: string }) {
  const { data } = useBoardInteractive(boardId)
  const poll = data?.running ? data.poll : null
  const drop = data?.running ? data.drop : null
  const left = useCountdown(poll?.status === "open" ? poll.closes_at : null)
  const dropLeft = useCountdown(drop?.ends_at)
  usePlacementAirTime(drop ? [drop] : undefined, "obs")
  return (
    <div className="pointer-events-none fixed inset-0 select-none text-white">
      {poll && (
        <div className="absolute right-8 top-28 w-[460px] rounded-xl bg-black/80 p-4 shadow-2xl backdrop-blur-sm">
          <div className="mb-2 flex items-center justify-between text-sm font-bold uppercase tracking-wide text-white/70">
            <span>{poll.kind === "prediction" ? "Predict" : "Poll"}</span>
            <span>{poll.status === "open" ? left : poll.status === "resolved" ? "Result" : "Closed"}</span>
          </div>
          <p className="mb-3 text-2xl font-bold leading-tight">{poll.question}</p>
          <PollBars poll={poll} large />
          <p className="mt-2 text-sm text-white/70">{poll.total} vote{poll.total === 1 ? "" : "s"} on MAJH · free, just for fun</p>
        </div>
      )}
      {drop && (
        <div className="absolute bottom-44 right-8 flex w-[520px] items-center gap-4 rounded-xl bg-black/85 p-4 shadow-2xl backdrop-blur-sm" style={{ boxShadow: "inset 0 0 0 2px #f59e0b" }}>
          {drop.image_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={drop.image_url} alt={drop.sponsor} className="h-16 w-24 shrink-0 object-contain" />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><Disclosure label={drop.disclosure} /><span className="text-sm text-white/70">{drop.sponsor} · {dropLeft}</span></div>
            <p className="truncate text-xl font-bold">{drop.drop_headline ?? drop.headline ?? drop.sponsor}</p>
            <p className="text-base font-semibold text-amber-300">{drop.cta_label ? `${drop.cta_label} · ` : ""}majhevents.com/go/{drop.short_code}</p>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ controller */
export function InteractiveControls({ boardId, placements }: { boardId: string; placements: LivePlacement[] }) {
  const { data, reload } = useBoardInteractive(boardId)
  const [kind, setKind] = useState<"poll" | "prediction">("poll")
  const [q, setQ] = useState("")
  const [opts, setOpts] = useState(["", ""])
  const [secs, setSecs] = useState("120")
  const [dropPl, setDropPl] = useState(placements[0]?.id ?? "")
  const [dropHead, setDropHead] = useState("")
  const [dropSecs, setDropSecs] = useState("300")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { if (!dropPl && placements[0]) setDropPl(placements[0].id) }, [placements, dropPl])
  const done = (r: { ok: boolean; error?: string }, text: string) => { setMsg(r.ok ? { ok: true, text } : { ok: false, text: r.error ?? "" }); reload() }
  const poll = data?.poll ?? null
  const drop = data?.drop ?? null
  const left = useCountdown(poll?.status === "open" ? poll.closes_at : null)
  if (data && !data.running) return <p className="text-sm text-muted-foreground">Interactive overlays are switched off right now.</p>
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">Poll or prediction</p>
        {poll && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm"><strong>{poll.question}</strong> <span className="text-muted-foreground">({poll.kind}, {poll.status === "open" ? `closes in ${left}` : poll.status}, {poll.total} votes)</span></p>
            <div className="rounded-md bg-black p-3 text-white"><PollBars poll={poll} /></div>
            <div className="flex flex-wrap gap-2">
              {poll.status === "open" && <Button size="sm" variant="outline" onClick={async () => done(await rpc("overlay_poll_close", { p_poll: poll.id, p_action: "close", p_correct: null }), "Voting closed.")}>Close voting</Button>}
              {poll.kind === "prediction" && poll.status !== "resolved" && poll.options.map((o, i) => (
                <Button key={i} size="sm" variant="secondary" onClick={async () => done(await rpc("overlay_poll_close", { p_poll: poll.id, p_action: "resolve", p_correct: i }), `Settled: ${o}.`)}>It was: {o}</Button>
              ))}
              {poll.status !== "resolved" && <Button size="sm" variant="ghost" onClick={async () => done(await rpc("overlay_poll_close", { p_poll: poll.id, p_action: "cancel", p_correct: null }), "Taken down.")}>Take it down</Button>}
            </div>
          </div>
        )}
        {(!poll || poll.status !== "open") && (
          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex gap-2">
              {(["poll", "prediction"] as const).map((k) => <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} onClick={() => setKind(k)}>{k === "poll" ? "Poll" : "Prediction"}</Button>)}
            </div>
            <p className="text-xs text-muted-foreground">{kind === "poll" ? "Viewers can change their vote while it's open." : "Viewers lock in one answer; you mark the right one afterwards."} Free to play: nothing is staked or won.</p>
            <div className="space-y-1"><Label htmlFor="ip-q">Question</Label><Input id="ip-q" value={q} maxLength={140} onChange={(e) => setQ(e.target.value)} placeholder="Who takes game 2?" /></div>
            {opts.map((o, i) => (
              <Input key={i} value={o} maxLength={60} aria-label={`Answer ${i + 1}`} placeholder={`Answer ${i + 1}`} onChange={(e) => setOpts((c) => c.map((x, j) => (j === i ? e.target.value : x)))} />
            ))}
            <div className="flex flex-wrap items-end gap-2">
              {opts.length < 6 && <Button size="sm" variant="ghost" onClick={() => setOpts((c) => [...c, ""])}>Add an answer</Button>}
              <div className="space-y-1"><Label htmlFor="ip-s">Open for (seconds)</Label><Input id="ip-s" className="w-28" inputMode="numeric" value={secs} onChange={(e) => setSecs(e.target.value)} /></div>
              <Button size="sm" onClick={async () => {
                const r = await rpc("overlay_poll_open", { p_board: boardId, p_kind: kind, p_question: q, p_options: opts, p_seconds: Number(secs) || null })
                done(r, "It's on your overlay and the watch page."); if (r.ok) { setQ(""); setOpts(["", ""]) }
              }}>Start</Button>
            </div>
          </div>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Sponsor drop</p>
        {drop ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <span><strong>{drop.sponsor}</strong>: {drop.drop_headline ?? drop.headline ?? "logo"} · ends {new Date(drop.ends_at).toLocaleTimeString()}</span>
            <Button size="sm" variant="outline" onClick={async () => done(await rpc("overlay_drop_end", { p_drop: drop.drop_id }), "Drop ended.")}>End it</Button>
          </div>
        ) : placements.length === 0 ? (
          <p className="text-sm text-muted-foreground">Put a sponsor on this board first; a drop spotlights one of them for a few minutes.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={dropPl} onChange={(e) => setDropPl(e.target.value)} aria-label="Sponsor">
              {placements.map((p) => <option key={p.id} value={p.id}>{p.sponsor} ({p.kind})</option>)}
            </select>
            <Input className="w-64" value={dropHead} maxLength={90} onChange={(e) => setDropHead(e.target.value)} placeholder="Headline (optional)" aria-label="Headline" />
            <Input className="w-24" inputMode="numeric" value={dropSecs} onChange={(e) => setDropSecs(e.target.value)} aria-label="Seconds" />
            <Button size="sm" onClick={async () => done(await rpc("overlay_drop_launch", { p_board: boardId, p_placement: dropPl, p_seconds: Number(dropSecs) || null, p_headline: dropHead || null }), "Drop is live.")}>Launch drop</Button>
          </div>
        )}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-600" : "text-destructive"}`}>{msg.text}</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ watch pages and tournament pages */
function SponsorCard({ p, drop }: { p: LivePlacement | Drop; drop?: boolean }) {
  const d = drop ? (p as Drop) : null
  const left = useCountdown(d?.ends_at)
  const body = (
    <div className={cn("flex items-center gap-3 rounded-lg border p-2.5", drop ? "border-amber-500/60 bg-amber-500/5" : "hover:bg-muted/40")}>
      {p.image_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.image_url} alt="" className="h-10 w-16 shrink-0 rounded bg-white/5 object-contain" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{p.sponsor}</span>
          {p.disclosure && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{p.disclosure}</span>}
          {d && <span className="text-xs text-amber-600">ends in {left}</span>}
        </div>
        <p className="truncate text-xs text-muted-foreground">{d?.drop_headline ?? p.headline ?? (p.has_link ? "Visit the sponsor" : "")}</p>
      </div>
      {p.has_link && <span className="shrink-0 text-xs font-semibold text-primary">{p.cta_label ?? "Open"} ↗</span>}
    </div>
  )
  if (!p.has_link) return body
  return <a href={`/go/${p.short_code}?from=web`} target="_blank" rel="sponsored noopener" className="block">{body}</a>
}

function VotePoll({ poll, onVoted }: { poll: Poll; onVoted: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const left = useCountdown(poll.status === "open" ? poll.closes_at : null)
  const open = poll.status === "open"
  const locked = poll.kind === "prediction" && poll.mine !== null
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-semibold uppercase tracking-wide">{poll.kind === "prediction" ? "Prediction" : "Poll"} · free</span>
        <span>{open ? `closes in ${left}` : poll.status === "resolved" ? "settled" : "closed"} · {poll.total} vote{poll.total === 1 ? "" : "s"}</span>
      </div>
      <p className="font-medium">{poll.question}</p>
      <div className="grid gap-1.5">
        {poll.options.map((o, i) => {
          const pctv = poll.total ? Math.round((poll.counts[i] / poll.total) * 100) : 0
          const mine = poll.mine === i
          const right = poll.status === "resolved" && poll.correct_index === i
          return (
            <button key={i} type="button" disabled={!open || locked}
              onClick={async () => { const r = await rpc("overlay_poll_vote", { p_poll: poll.id, p_option: i }); setErr(r.ok ? null : r.error ?? null); onVoted() }}
              className={cn("relative overflow-hidden rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-default", mine && "border-primary", right && "border-green-600")}>
              <span className={cn("absolute inset-y-0 left-0", right ? "bg-green-500/20" : "bg-primary/10")} style={{ width: `${pctv}%` }} />
              <span className="relative flex justify-between"><span>{right ? "✓ " : ""}{o}{mine ? " (you)" : ""}</span><span className="tabular-nums text-muted-foreground">{pctv}%</span></span>
            </button>
          )
        })}
      </div>
      {poll.status === "resolved" && poll.mine !== null && <p className="text-xs">{poll.mine === poll.correct_index ? "You called it." : "Not this time."} <Link href="/dashboard/predictions" className="underline">Your record</Link></p>}
      {err && <p className="text-xs text-destructive">{err}{err === REASON.sign_in ? <> <Link href={`/auth/login?next=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : "/")}`} className="underline">Sign in</Link></> : null}</p>}
    </div>
  )
}

export function StreamSponsors({ kind, id }: { kind: "studio" | "obs"; id: string }) {
  const load = useCallback(async () => {
    const supabase = createClient()
    const [{ data: s }, { data: i }] = await Promise.all([supabase.rpc("watch_sponsors", { p_kind: kind, p_id: id }), supabase.rpc("watch_interactive", { p_kind: kind, p_id: id })])
    return { sponsors: (s as { placements: LivePlacement[] } | null)?.placements ?? [], inter: i as { running: boolean; polls: Poll[]; drops: Drop[] } | null }
  }, [kind, id])
  const { data, reload } = useLive(`${kind}-${id}`, load, [{ table: "overlay_polls" }, { table: "overlay_drops" }], 15000)
  const sponsors = data?.sponsors ?? []
  const drops = data?.inter?.running ? data.inter.drops : []
  const polls = data?.inter?.running ? data.inter.polls : []
  const shown = [...sponsors.filter((p) => !drops.some((d) => d.id === p.id)), ...drops]
  usePlacementAirTime(shown.length ? shown : undefined, "web")
  if (sponsors.length === 0 && drops.length === 0 && polls.length === 0) return null
  return (
    <section className="mt-4 space-y-3" aria-label="Sponsors and polls on this stream">
      {polls.map((p) => <VotePoll key={p.id} poll={p} onVoted={reload} />)}
      {drops.map((d) => <SponsorCard key={d.drop_id} p={d} drop />)}
      {sponsors.filter((p) => !drops.some((d) => d.id === p.id)).length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">On this stream</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {sponsors.filter((p) => !drops.some((d) => d.id === p.id)).map((p) => <SponsorCard key={p.id} p={p} />)}
          </div>
        </div>
      )}
    </section>
  )
}

export function TournamentSponsors({ tournamentId, className }: { tournamentId: string; className?: string }) {
  const [list, setList] = useState<LivePlacement[]>([])
  useEffect(() => {
    let live = true
    const go = () => createClient().rpc("tournament_live_placements", { p_tournament: tournamentId }).then(({ data }) => { if (live) setList((data as LivePlacement[] | null) ?? []) })
    go(); const t = setInterval(go, 60000)
    return () => { live = false; clearInterval(t) }
  }, [tournamentId])
  usePlacementAirTime(list.length ? list : undefined, "web")
  if (list.length === 0) return null
  return (
    <section className={cn("space-y-1.5", className)} aria-label="Event sponsors">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">This event is sponsored by</p>
      <div className="grid gap-2 sm:grid-cols-2">{list.map((p) => <SponsorCard key={p.id} p={p} />)}</div>
    </section>
  )
}

/* The program overlay (tournament broadcast): the event's sponsor logos in a corner, each with its label. */
export function ProgramSponsors({ tournamentId }: { tournamentId: string }) {
  const [list, setList] = useState<LivePlacement[]>([])
  useEffect(() => {
    let live = true
    const go = () => createClient().rpc("tournament_live_placements", { p_tournament: tournamentId }).then(({ data }) => { if (live) setList((data as LivePlacement[] | null) ?? []) })
    go(); const t = setInterval(go, 30000)
    return () => { live = false; clearInterval(t) }
  }, [tournamentId])
  usePlacementAirTime(list.length ? list : undefined, "obs")
  const logos = list.filter((p) => p.image_url).slice(0, 3)
  if (logos.length === 0) return null
  return (
    <div style={{ position: "absolute", right: 24, bottom: 24, display: "flex", gap: 16, alignItems: "center", background: "rgba(0,0,0,0.6)", borderRadius: 12, padding: "8px 14px" }}>
      {logos.map((p) => (
        <div key={p.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.image_url ?? ""} alt={p.sponsor} style={{ height: 44, maxWidth: 140, objectFit: "contain" }} />
          {p.disclosure && <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", background: "rgba(255,255,255,0.9)", color: "#000", borderRadius: 4, padding: "1px 6px" }}>{p.disclosure}</span>}
        </div>
      ))}
    </div>
  )
}
