import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { match, maskSecrets, normalize, type SkillInput, type SkillRow } from "@/lib/guardians/router"

/*
  The Guardians' conversation engine, fully deterministic (migration 192). One message in, one reply out:
    1. a flow in progress takes the message as the answer to its current question (list pick, choice, pattern, text);
    2. otherwise the message is matched against the skill rows: confident -> start that skill; weak -> "did you mean" (top 3);
    3. nothing -> the approved help answers (help_search); still nothing -> a one-tap "talk to a person" (a support case).
  Anything that changes something shows a confirmation card first; the Confirm button carries a one-time token kept on the
  server, so the browser can't change what is confirmed. Skills run with the PERSON's own session (`user`), so row security
  and every referee function apply; the service client (`admin`) only reads rows and writes the session and the log.
*/

export type Option = { label: string; value: string; hint?: string }
export type Action = { label: string; href: string }
export type Reply = {
  guardian: string
  kind: "text" | "ask" | "options" | "confirm" | "result" | "articles" | "signin" | "case"
  text: string
  options?: Option[]
  actions?: Action[]
  articles?: Array<{ slug: string; question: string; answer: string }>
  confirm?: { token: string; label: string }
  reference?: string
  log_id?: number
  ok?: boolean
}
export type EngineInput =
  | { type: "message"; text: string }
  | { type: "pick"; value: string }
  | { type: "confirm"; token: string }
  | { type: "cancel" }
  | { type: "skill"; key: string }
type Flow = { skill: string; step: number; values: Record<string, string>; options?: Option[] }
type Pending = { token: string; skill: string; args: Record<string, string>; expires: number }
type Rows = {
  deployment: { id: string; tenant_id: string; confident_score: number; weak_score: number; staff_hours: { tz: string; open: string; close: string } | null }
  skills: SkillRow[]
  synonyms: Record<string, string>
  guardians: Record<string, { name: string; greeting: string; sort?: number }>
}
type Ctx = {
  admin: SupabaseClient
  user: SupabaseClient
  userId: string | null
  session: string
  rows: Rows
  minor: boolean
  page: string
  started: number
  flow: Flow | null
  pending: Pending | null
  guardian: string
  lastMessage: string
}

const CANCEL = new Set(["cancel", "stop", "nevermind", "never mind", "quit", "exit", "/cancel"])

export async function loadRows(admin: SupabaseClient, deploymentId: string): Promise<Rows> {
  const { data, error } = await admin.rpc("guardian_engine_rows", { p_deployment: deploymentId })
  if (error) throw new Error(error.message)
  return data as Rows
}

export async function handle(base: Omit<Ctx, "flow" | "pending" | "guardian" | "lastMessage" | "minor">, input: EngineInput): Promise<{ reply: Reply; session: string }> {
  const { data: s } = await base.admin.rpc("guardian_session_get", { p_session: base.session, p_deployment: base.rows.deployment.id, p_user: base.userId })
  let session = base.session
  let state = s as { ok: boolean; guardian?: string; flow?: Flow | null; pending?: Pending | null; is_minor?: boolean } | null
  if (!state?.ok) {
    // a session from another person or site: start a clean one
    session = crypto.randomUUID()
    const { data: fresh } = await base.admin.rpc("guardian_session_get", { p_session: session, p_deployment: base.rows.deployment.id, p_user: base.userId })
    state = fresh as typeof state
  }
  const ctx: Ctx = {
    ...base, session, minor: !!state?.is_minor, flow: state?.flow ?? null, pending: state?.pending ?? null,
    guardian: state?.guardian ?? "lion", lastMessage: input.type === "message" ? input.text : "",
  }
  let reply: Reply
  try {
    reply = await route(ctx, input)
  } catch (err) {
    console.error("[guardians]", err)
    ctx.flow = null
    ctx.pending = null
    reply = await say(ctx, {
      guardian: ctx.guardian, kind: "options", ok: false,
      text: "That hit a snag on our side, and it's been logged. Try again, or I can get a person to help.",
      options: [{ label: "Talk to a person", value: "skill:lion.talk_to_person" }],
    }, "error", null)
  }
  await ctx.admin.rpc("guardian_session_put", { p_session: ctx.session, p_guardian: reply.guardian, p_flow: ctx.flow, p_pending: ctx.pending })
  return { reply, session: ctx.session }
}

async function route(ctx: Ctx, input: EngineInput): Promise<Reply> {
  if (input.type === "cancel" || (input.type === "message" && CANCEL.has(normalize(input.text)))) {
    const had = ctx.flow || ctx.pending
    ctx.flow = null
    ctx.pending = null
    return say(ctx, { guardian: ctx.guardian, kind: "text", text: had ? "Cancelled. Nothing was changed." : "Nothing to cancel. What would you like to do?" }, "cancelled", null)
  }
  if (input.type === "confirm") return confirm(ctx, input.token)
  if (input.type === "skill") { ctx.flow = null; ctx.pending = null; return startSkill(ctx, input.key, "") }
  if (input.type === "pick" && input.value.startsWith("skill:")) { ctx.flow = null; ctx.pending = null; return startSkill(ctx, input.value.slice(6), "") }
  if (input.type === "pick" && input.value.startsWith("href:")) {
    return say(ctx, { guardian: ctx.guardian, kind: "result", text: "Opening it now.", actions: [{ label: "Open", href: input.value.slice(5) }] }, "link", null)
  }
  if (ctx.flow) {
    const answer = input.type === "pick" ? input.value : input.text
    // a slash command always starts fresh
    if (!(input.type === "message" && input.text.trim().startsWith("/"))) return answerFlow(ctx, answer)
    ctx.flow = null
  }
  ctx.pending = null
  const text = input.type === "message" ? input.text : input.value
  return understand(ctx, text)
}

async function understand(ctx: Ctx, text: string): Promise<Reply> {
  const { confident_score, weak_score } = ctx.rows.deployment
  const ranked = match(text, ctx.rows.skills, ctx.rows.synonyms)
  const best = ranked[0]
  if (best && best.score >= confident_score) return startSkill(ctx, best.skill.key, text, best.score)
  if (best && best.score >= weak_score) {
    // not sure: the closest skills, plus what the help pages say about the same words
    const top = ranked.slice(0, 3)
    const { data } = await ctx.user.rpc("help_search", { p_q: text, p_limit: 2 })
    const articles = (data ?? []) as Array<{ slug: string; question: string; answer: string }>
    return say(ctx, {
      guardian: top[0].skill.guardian, kind: articles.length ? "articles" : "options",
      text: articles.length ? "Here's what the help pages say, or pick what you want to do:"
        : top.length === 1 ? `Did you mean "${top[0].skill.title}"?` : "Did you mean one of these?",
      articles: articles.length ? articles : undefined,
      options: [...top.map((r) => ({ label: r.skill.title, value: `skill:${r.skill.key}`, hint: r.skill.description })),
                { label: "Talk to a person", value: "skill:lion.talk_to_person" }],
    }, "proposed", null, best.score)
  }
  return helpAnswer(ctx, text)
}

async function helpAnswer(ctx: Ctx, text: string): Promise<Reply> {
  const { data } = await ctx.user.rpc("help_search", { p_q: text, p_limit: 3 })
  const articles = (data ?? []) as Array<{ slug: string; question: string; answer: string }>
  if (articles.length) {
    return say(ctx, {
      guardian: "lion", kind: "articles", text: "Here's what the help pages say:", articles,
      options: [{ label: "That didn't answer it: talk to a person", value: "skill:lion.talk_to_person" }],
    }, "help", "lion.help")
  }
  return say(ctx, {
    guardian: "lion", kind: "options",
    text: "I don't have an answer for that yet. A person can help, and I've noted the question so we can add it.",
    options: [{ label: "Talk to a person", value: "skill:lion.talk_to_person" }, { label: "What can I do here?", value: "skill:lion.tour" },
              { label: "Browse the help", value: "href:/help" }],
  }, "unmatched", null)
}

function skillByKey(ctx: Ctx, key: string): SkillRow | null {
  return ctx.rows.skills.find((s) => s.key === key) ?? null
}

async function startSkill(ctx: Ctx, key: string, text: string, score?: number): Promise<Reply> {
  const sk = skillByKey(ctx, key)
  if (!sk) return say(ctx, { guardian: ctx.guardian, kind: "text", text: "That isn't available here right now." }, "refused", key)
  ctx.guardian = sk.guardian
  if (sk.requires_sign_in && !ctx.userId) {
    return say(ctx, {
      guardian: sk.guardian, kind: "signin", text: `"${sk.title}" needs you signed in. It takes a minute, and you'll come straight back here.`,
      actions: [{ label: "Sign in", href: `/auth/login?next=${encodeURIComponent(ctx.page)}` }, { label: "Create an account", href: "/auth/sign-up" }],
    }, "refused", sk.key, score)
  }
  if (sk.kind === "link") {
    return say(ctx, { guardian: sk.guardian, kind: "result", text: `${sk.title}: ${sk.description}.`, actions: [{ label: `Open ${sk.title}`, href: sk.target! }] }, "link", sk.key, score)
  }
  if (sk.kind === "menu") return menu(ctx, sk, score)
  if (sk.kind === "help") {
    const q = text.replace(/^\/help\b/i, "").trim()
    if (q.length >= 3) return helpAnswer(ctx, q)
    ctx.flow = { skill: sk.key, step: 0, values: {} }
    return say(ctx, { guardian: "lion", kind: "ask", text: "What's your question?" }, "asked", sk.key, score)
  }
  // rpc and case skills: fill inputs one at a time
  ctx.flow = { skill: sk.key, step: 0, values: {} }
  if (!sk.inputs.length) return finishInputs(ctx, sk)
  return ask(ctx, sk)
}

async function menu(ctx: Ctx, sk: SkillRow, score?: number): Promise<Reply> {
  const target = sk.key === "lion.tour" ? null : sk.target
  if (!target) {
    // every Guardian switched on for this deployment, in its own order (rows, not a list in code)
    const order = Object.entries(ctx.rows.guardians).filter(([g]) => g !== "lion").sort((a, b) => (a[1].sort ?? 99) - (b[1].sort ?? 99)).map(([g]) => g)
    const options: Option[] = order.filter((g) => skillByKey(ctx, `lion.meet_${g}`)).map((g) => ({
      label: ctx.rows.guardians[g].name, value: `skill:lion.meet_${g}`,
      hint: skillByKey(ctx, `lion.meet_${g}`)?.description,
    }))
    options.push({ label: "Talk to a person", value: "skill:lion.talk_to_person" })
    return say(ctx, { guardian: "lion", kind: "options", text: "Here's who can help with what. Tap one, or just tell me what you're after.", options }, "menu", sk.key, score)
  }
  const g = ctx.rows.guardians[target]
  const skills = ctx.rows.skills.filter((s) => s.guardian === target && s.in_menu).sort((a, b) => a.menu_order - b.menu_order)
  ctx.guardian = target
  return say(ctx, {
    guardian: target, kind: "options", text: g?.greeting ?? "Here's what I can do.",
    options: skills.map((s) => ({ label: s.title, value: `skill:${s.key}`, hint: s.description })),
  }, "handoff", sk.key, score)
}

async function listOptions(ctx: Ctx, input: SkillInput): Promise<Option[]> {
  if (input.type === "choice") return (input.options ?? []).map((o) => ({ label: o.label, value: o.id }))
  if (input.type !== "list" || !input.source) return []
  const { data, error } = await ctx.user.rpc(input.source)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Array<{ id: string; label: string }>).map((o) => ({ label: o.label, value: String(o.id) }))
}

async function ask(ctx: Ctx, sk: SkillRow): Promise<Reply> {
  const flow = ctx.flow!
  const input = sk.inputs[flow.step]
  if (input.type === "list" || input.type === "choice") {
    const options = await listOptions(ctx, input)
    if (!options.length) {
      ctx.flow = null
      return say(ctx, { guardian: sk.guardian, kind: "options", text: input.empty ?? "There's nothing to pick from right now.",
        options: [{ label: "Talk to a person", value: "skill:lion.talk_to_person" }] }, "refused", sk.key)
    }
    flow.options = options
    return say(ctx, {
      guardian: sk.guardian, kind: "options", text: input.prompt,
      options: options.map((o, i) => ({ ...o, label: `${i + 1}. ${o.label}` })).concat([{ label: "Cancel", value: "cancel" }]),
    }, "asked", sk.key)
  }
  flow.options = undefined
  return say(ctx, { guardian: sk.guardian, kind: "ask", text: input.prompt }, "asked", sk.key)
}

async function answerFlow(ctx: Ctx, raw: string): Promise<Reply> {
  const flow = ctx.flow!
  const sk = skillByKey(ctx, flow.skill)
  if (!sk) { ctx.flow = null; return understand(ctx, raw) }
  if (raw === "cancel") return route(ctx, { type: "cancel" })
  if (sk.kind === "help") { ctx.flow = null; return helpAnswer(ctx, raw) }
  const input = sk.inputs[flow.step]
  const answer = raw.trim()
  let value: string | null = null
  if (input.type === "list" || input.type === "choice") {
    const options = flow.options ?? (await listOptions(ctx, input))
    const n = Number(answer)
    const picked = options.find((o) => o.value === answer)
      ?? (Number.isInteger(n) && n >= 1 && n <= options.length ? options[n - 1] : undefined)
      ?? options.find((o) => normalize(o.label) === normalize(answer))
    if (!picked) {
      return say(ctx, {
        guardian: sk.guardian, kind: "options", text: `Pick one of these (tap it or reply with its number). ${input.prompt}`,
        options: options.map((o, i) => ({ ...o, label: `${i + 1}. ${o.label}` })).concat([{ label: "Cancel", value: "cancel" }]),
      }, "asked", sk.key)
    }
    value = picked.value
  } else if (input.type === "pattern") {
    let ok = false
    try { ok = new RegExp(input.pattern ?? ".+").test(answer) } catch { ok = false }
    if (!ok) return say(ctx, { guardian: sk.guardian, kind: "ask", text: `That doesn't look right. ${input.prompt}` }, "asked", sk.key)
    value = answer
  } else {
    if (answer.length < 2) return say(ctx, { guardian: sk.guardian, kind: "ask", text: input.prompt }, "asked", sk.key)
    value = answer.slice(0, 1000)
  }
  flow.values[input.name] = value
  flow.step += 1
  flow.options = undefined
  if (flow.step < sk.inputs.length) return ask(ctx, sk)
  return finishInputs(ctx, sk)
}

async function finishInputs(ctx: Ctx, sk: SkillRow): Promise<Reply> {
  const values = ctx.flow?.values ?? {}
  ctx.flow = null
  if (sk.kind === "case") {
    const subject = values.subject ?? sk.title
    const { data, error } = await ctx.user.rpc("guardian_case_open", {
      p_guardian: sk.guardian, p_subject: subject, p_detail: subject, p_session: ctx.session, p_deployment: ctx.rows.deployment.id, p_tournament: null,
    })
    if (error) throw new Error(error.message)
    const r = data as { ok: boolean; reason?: string; reference?: string; routed_to?: string }
    if (!r.ok) {
      const why = r.reason === "slow_down" ? "You've opened a few cases in the last few minutes. Wait a little, or add to an open one." : "I couldn't open the case."
      return say(ctx, { guardian: sk.guardian, kind: "result", ok: false, text: why, actions: [{ label: "My support cases", href: "/dashboard/support" }] }, "refused", sk.key)
    }
    return say(ctx, {
      guardian: sk.guardian, kind: "case", ok: true, reference: r.reference,
      text: `Case ${r.reference} is open and with ${r.routed_to?.toLowerCase() ?? "the team"}. ${staffHoursLine(ctx.rows.deployment.staff_hours)} Their reply comes to your notifications and your support cases.`,
      actions: [{ label: "My support cases", href: "/dashboard/support" }],
    }, "case", sk.key)
  }
  const args = Object.fromEntries(Object.entries(values).map(([k, v]) => [`p_${k}`, v]))
  if (sk.authority === "read" || sk.authority === "explain") return execute(ctx, sk, args)
  // anything that changes something: a confirmation card first
  let preview = `${sk.title}?`
  if (sk.preview) {
    const { data, error } = await ctx.user.rpc(sk.preview, args)
    if (error) throw new Error(error.message)
    preview = (data as { text?: string } | null)?.text ?? preview
  }
  const token = crypto.randomUUID()
  ctx.pending = { token, skill: sk.key, args, expires: Date.now() + 10 * 60_000 }
  return say(ctx, { guardian: sk.guardian, kind: "confirm", text: preview, confirm: { token, label: "Confirm" }, options: [{ label: "Cancel", value: "cancel" }] }, "confirm", sk.key)
}

async function confirm(ctx: Ctx, token: string): Promise<Reply> {
  const p = ctx.pending
  if (!p || p.token !== token || p.expires < Date.now()) {
    ctx.pending = null
    return say(ctx, { guardian: ctx.guardian, kind: "text", text: "That confirmation has expired, so nothing was done. Start again whenever you're ready." }, "cancelled", p?.skill ?? null)
  }
  ctx.pending = null
  const sk = skillByKey(ctx, p.skill)
  if (!sk) return say(ctx, { guardian: ctx.guardian, kind: "text", text: "That isn't available here any more." }, "refused", p.skill)
  return execute(ctx, sk, p.args)
}

async function execute(ctx: Ctx, sk: SkillRow, args: Record<string, string>): Promise<Reply> {
  const { data, error } = await ctx.user.rpc(sk.target!, args)
  if (error) {
    return say(ctx, { guardian: sk.guardian, kind: "options", ok: false,
      text: "That hit a snag on our side, and it's been logged. Try again, or I can get a person to help.",
      options: [{ label: "Talk to a person", value: "skill:lion.talk_to_person" }] }, "error", sk.key)
  }
  const r = (data ?? {}) as { ok?: boolean; text?: string; reason?: string; actions?: Action[] }
  if (r.reason === "sign_in_required") {
    return say(ctx, { guardian: sk.guardian, kind: "signin", text: "You'll need to sign in for that.",
      actions: [{ label: "Sign in", href: `/auth/login?next=${encodeURIComponent(ctx.page)}` }] }, "refused", sk.key)
  }
  return say(ctx, { guardian: sk.guardian, kind: "result", ok: r.ok !== false, text: r.text ?? (r.ok === false ? "That wasn't allowed." : "Done."), actions: r.actions ?? [] },
    r.ok === false ? "refused" : "done", sk.key)
}

function staffHoursLine(h: Rows["deployment"]["staff_hours"]): string {
  if (!h) return "The team replies as soon as they can."
  return `The team replies between ${h.open} and ${h.close} (${h.tz.replace("_", " ")} time).`
}

async function say(ctx: Ctx, reply: Reply, outcome: string, skill: string | null, score?: number): Promise<Reply> {
  const { data } = await ctx.admin.rpc("guardian_log_add", {
    p_session: ctx.session, p_deployment: ctx.rows.deployment.id, p_user: ctx.userId, p_guardian: reply.guardian, p_skill: skill,
    p_outcome: outcome, p_score: score ?? null, p_message: ctx.lastMessage ? maskSecrets(ctx.lastMessage) : null,
    p_duration: Date.now() - ctx.started, p_minor: ctx.minor,
  })
  if (["result", "articles", "case"].includes(reply.kind) || outcome === "unmatched") reply.log_id = (data as number | null) ?? undefined
  return reply
}
