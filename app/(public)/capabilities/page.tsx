import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "MAJH capabilities: eight Guardians, one platform",
  description: "What MAJH can run for your community, store, event or organisation, as a widget, an API or an AI-agent tool.",
}

/*
  /capabilities (public, migration 195): the capability layer, straight from the Guardian skill rows. Live skills work today;
  designed skills are written up and switched off until a business needs them. Nothing here is typed by hand.
*/
type Skill = { key: string; title: string; description: string; purpose: string | null; status: "live" | "designed"; maturity: number; interfaces: string[] }
type Guardian = { key: string; name: string; persona: string | null; title: string; department: string; stands_for: string; tagline: string | null; accent: string; avatar: string; live: boolean; skills: Skill[]
  art?: { full?: string; thinking?: string; poster?: string; artist?: string; poses?: Record<string, string> } }
const MATURITY = ["", "Designed", "Built", "Verified", "In use", "Portable", "Commercial"]

export default async function CapabilitiesPage() {
  const supabase = await createClient()
  const { data } = await supabase.rpc("guardian_catalog")
  const guardians = (data ?? []) as Guardian[]
  const live = guardians.flatMap((g) => g.skills).filter((s) => s.status === "live").length
  const designed = guardians.flatMap((g) => g.skills).filter((s) => s.status === "designed").length
  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-10">
      <div className="space-y-3 text-center">
        <h1 className="text-3xl font-bold md:text-4xl">Eight Guardians. One platform.</h1>
        <p className="mx-auto max-w-2xl text-muted-foreground">
          Each Guardian runs one department of your community, store, event or organisation. Every skill follows set steps, changes nothing
          without a confirmation, and hands over to a person when it should. {live} skills are live today; {designed} more are designed and
          ready to build when a partner needs them.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild><Link href="/contact">Talk to us about a pilot</Link></Button>
          <Button asChild variant="outline"><Link href="/help#guardians">How the Guardians work</Link></Button>
        </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {guardians.map((g) => (
          <section key={g.key} className="space-y-3 rounded-xl border p-5" style={{ borderTopColor: g.accent, borderTopWidth: 4 }}>
            {g.art?.full && (
              // Full-body art by KapMedia9 (core.guardians.art, migration 214)
              // eslint-disable-next-line @next/next/no-img-element
              <img src={g.art.full} alt={`${g.name}, MAJH Guardian`} loading="lazy"
                   className="float-right ml-3 h-44 w-auto object-contain drop-shadow-md sm:h-56" />
            )}
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.avatar} alt={g.name} className="h-16 w-16 rounded-full border-2 object-cover" style={{ borderColor: g.accent }} />
              <div>
                <h2 className="text-xl font-semibold">{g.name}</h2>
                <p className="text-sm text-muted-foreground">{g.title} · {g.department}</p>
                <p className="text-xs" style={{ color: g.accent }}>{g.tagline}</p>
              </div>
              {!g.live && <Badge variant="outline" className="ml-auto">Coming</Badge>}
            </div>
            <ul className="space-y-2 text-sm">
              {g.skills.map((s) => (
                <li key={s.key} className="flex items-start justify-between gap-2 border-t pt-2">
                  <div>
                    <p className="font-medium">{s.title}</p>
                    <p className="text-xs text-muted-foreground">{s.purpose ?? s.description}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={s.status === "live" ? "default" : "secondary"}>{s.status === "live" ? "Live" : "Designed"}</Badge>
                    <span className="text-[10px] text-muted-foreground">{MATURITY[s.maturity]} · {s.interfaces.join(", ")}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground">
        Widget: runs on your own site. API: for your developers. MCP: for AI assistants and agents. Character art by KapMedia9; the remaining
        Guardians' art is on its way.
      </p>
    </div>
  )
}
