/*
  The Guardians' deterministic matcher (migration 192). No model: a message is normalised, synonyms from
  core.guardian_synonyms are applied, and every enabled skill's triggers (rows in core.guardian_skills) add their score.
  Trigger kinds: command ("/join"), exact (the whole message), regex (on the normalised text), all (every word present),
  any (at least one word present). Plural "s" is dropped on both sides, so "tournaments" matches "tournament".
  The same function runs the golden corpus on /dashboard/admin/guardians, so what admins test is what visitors get.
*/
export type Trigger = { kind: "command" | "exact" | "regex" | "all" | "any"; pattern: string; score: number }
export type SkillInput = {
  name: string
  type: "list" | "pattern" | "text" | "choice"
  prompt: string
  source?: string
  pattern?: string
  options?: Array<{ id: string; label: string }>
  empty?: string
}
export type SkillRow = {
  key: string
  guardian: string
  kind: "link" | "rpc" | "menu" | "case" | "help"
  authority: string
  title: string
  description: string
  target: string | null
  preview: string | null
  inputs: SkillInput[]
  triggers: Trigger[]
  requires_sign_in: boolean
  in_menu: boolean
  menu_order: number
  priority: number
}
export type Ranked = { skill: SkillRow; score: number }

export function normalize(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}\s/-]/gu, " ").replace(/\s+/g, " ").trim()
}

const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)

export function words(text: string, synonyms: Record<string, string>): Set<string> {
  const out = new Set<string>()
  for (const raw of normalize(text).split(/[\s-]+/)) {
    if (!raw) continue
    const w = synonyms[raw] ?? synonyms[stem(raw)] ?? stem(raw)
    out.add(stem(w))
  }
  return out
}

const regexCache = new Map<string, RegExp | null>()
function re(pattern: string): RegExp | null {
  if (!regexCache.has(pattern)) {
    try { regexCache.set(pattern, new RegExp(pattern, "i")) } catch { regexCache.set(pattern, null) }
  }
  return regexCache.get(pattern) ?? null
}

export function match(text: string, skills: SkillRow[], synonyms: Record<string, string>): Ranked[] {
  const t = normalize(text)
  const w = words(text, synonyms)
  const ranked: Ranked[] = []
  for (const sk of skills) {
    let score = 0
    for (const tr of sk.triggers ?? []) {
      let hit = false
      if (tr.kind === "command") hit = t === `/${tr.pattern}` || t.startsWith(`/${tr.pattern} `)
      else if (tr.kind === "exact") hit = t === normalize(tr.pattern)
      else if (tr.kind === "regex") hit = re(tr.pattern)?.test(t) ?? false
      else {
        const need = [...words(tr.pattern, synonyms)]
        hit = tr.kind === "all" ? need.length > 0 && need.every((x) => w.has(x)) : need.some((x) => w.has(x))
      }
      if (hit) score += tr.score
    }
    if (score > 0) ranked.push({ skill: sk, score })
  }
  return ranked.sort((a, b) => b.score - a.score || b.skill.priority - a.skill.priority || a.skill.menu_order - b.skill.menu_order)
}

/** Card numbers, passwords and one-time codes typed by mistake never reach the log. */
export function maskSecrets(s: string): string {
  return s
    .replace(/\b(?:\d[ -]?){12,19}\b/g, "[card number]")
    .replace(/\b(password|passwd|pwd|pin|passcode)\b\s*(is|:|=)?\s*\S+/gi, "$1 [hidden]")
    .replace(/\b(code|otp)\b\s*(is|:|=)?\s*\d{4,8}\b/gi, "$1 [hidden]")
}
