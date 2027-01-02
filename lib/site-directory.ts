import "server-only"
import siteMap from "@/lib/site-map.generated.json"
import { createClient } from "@/lib/supabase/server"

/*
  The page directory (migration 239). Which pages exist comes from the code: lib/site-map.generated.json, written by
  scripts/site-map.py and checked in CI, so a new page can't be missing. Rows in public.site_pages add the human parts
  (title, description, section, owner Guardian) and the status: archived pages stay listed and open, never removed.
  Sections and their Guardians are rows too (public.site_sections).
*/
export type MapRow = {
  path: string; file: string; area: string; title: string | null; dynamic: boolean; signed_in: boolean
  inbound: number; sources: string[]; in_nav: boolean; status: "reachable" | "single_path" | "orphan" | "entry"
}
export type Section = { key: string; label: string; blurb: string | null; audience: "public" | "admin"
  guardian: { key: string; name: string; avatar: string; title: string } | null }
export type DirPage = { path: string; title: string; description: string | null; section: string; guardian: string | null
  archived: boolean; archive_note: string | null; signed_in: boolean; dynamic: boolean; reach: MapRow["status"]; inbound: number
  sources: string[]; in_nav: boolean; sort: number | null }

// where a page belongs when no row says otherwise (first match wins)
const RULES: Array<[RegExp, string]> = [
  [/^\/(overlay|embed|auth|go|share|offline|tip|widget)(\/|$)|^\/play\/join\/|^\/studio\/camera\/|^\/invoice\/|^\/proposal\//, "system"],
  [/^\/(dashboard\/admin|admin)(\/|$)/, "admin"],
  [/^\/(play|match|players)(\/|$)|^\/play$/, "play"],
  [/^\/(esports)(\/|$)|^\/dashboard\/(tournaments|player-controller|player-portal|staff)(\/|$)/, "compete"],
  [/^\/(live|watch|clips|media|studio|sponsors|sponsorship)(\/|$)|^\/dashboard\/(studio|stream|media|creator|recordings|boards|sponsors)(\/|$)/, "watch"],
  [/^\/(stores|checkout)(\/|$)|^\/dashboard\/(store|my-store|carts|orders|my-sales)(\/|$)/, "stores"],
  [/^\/(calendar)(\/|$)|^\/dashboard\/(events|my-events|ticketing|tickets)(\/|$)/, "events"],
  [/^\/(carbardmv|bar-cafe|catering|rentals|events)(\/|$)|^\/dashboard\/(carbardmv|kds|pos|rentals|my-bookings)(\/|$)/, "hospitality"],
  [/^\/dashboard\/(wallet|rewards|financial|financials|tips|organizer)(\/|$)/, "money"],
  [/^\/(community|news|help|capabilities|about|contact|recruitment|notifications|onboarding|explore|spotlight|membership)(\/|$)|^\/dashboard\/(support|membership)(\/|$)/, "community"],
  [/^\/dashboard\/(ads|architect|team|role-requests|data)(\/|$)/, "business"],
  [/^\/(profile|settings|privacy|terms|dashboard)(\/|$)|^\/$/, "account"],
]
export function sectionFor(path: string) {
  return RULES.find(([re]) => re.test(path))?.[1] ?? "community"
}

function cleanTitle(t: string | null, path: string) {
  const fromMeta = t?.replace(/\s*[|–-]\s*(MAJH.*|Dashboard|Admin|CARBARDMV.*|Financial Dashboard.*|Creator Dashboard|Ads Manager|Settings)$/i, "")
    .replace(/\s+Events$/, "").trim()
  if (fromMeta) return fromMeta
  const last = path.split("/").filter((s) => s && !s.startsWith("[")).pop() ?? "Home"
  const words = last.replace(/[-_]/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export async function loadDirectory() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("site_directory_meta")
  const meta = (data ?? { admin: false, sections: [], pages: [] }) as {
    admin: boolean; sections: Section[]
    pages: Array<{ path: string; title: string | null; description: string | null; section: string | null; guardian: string | null; status: string; archive_note: string | null; sort: number | null }>
  }
  const rows = new Map(meta.pages.map((p) => [p.path, p]))
  const pages: DirPage[] = (siteMap.rows as MapRow[]).map((m) => {
    const r = rows.get(m.path)
    return {
      path: m.path, title: r?.title ?? cleanTitle(m.title, m.path), description: r?.description ?? null,
      section: r?.section ?? sectionFor(m.path), guardian: r?.guardian ?? null, archived: r?.status === "archived",
      archive_note: r?.archive_note ?? null, signed_in: m.signed_in || m.path.startsWith("/dashboard"), dynamic: m.dynamic,
      reach: m.status, inbound: m.inbound, sources: m.sources, in_nav: m.in_nav, sort: r?.sort ?? null,
    }
  })
  return { admin: meta.admin, sections: meta.sections, pages, summary: siteMap.summary as Record<string, number> }
}

/** What a viewer sees in the directory: admin sections only for platform admins; pages that need an id are reached from their list. */
export function visibleDirectory(d: Awaited<ReturnType<typeof loadDirectory>>) {
  const sections = d.sections.filter((s) => s.audience === "public" || d.admin)
  const keys = new Set(sections.map((s) => s.key))
  const pages = d.pages.filter((p) => keys.has(p.section) && !p.dynamic)
    .sort((a, b) => (a.sort ?? 999) - (b.sort ?? 999) || a.path.split("/").length - b.path.split("/").length || a.title.localeCompare(b.title))
  return sections.map((s) => ({ ...s, pages: pages.filter((p) => p.section === s.key && !p.archived), archived: pages.filter((p) => p.section === s.key && p.archived) }))
    .filter((s) => s.pages.length + s.archived.length > 0)
}
