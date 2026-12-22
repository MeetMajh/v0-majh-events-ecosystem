import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { AccessNotice } from "@/components/access-notice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { match, type SkillRow } from "@/lib/guardians/router"
import { CorpusForm, CorpusRemove, SkillEditor, SynonymForm } from "@/components/guardians/guardian-admin-controls"

export const dynamic = "force-dynamic"
export const metadata = { title: "Guardians" }

/*
  /dashboard/admin/guardians (platform admins): how the Guardians are doing and the rows that drive them (migration 192).
  The test sentences run through the same matcher visitors use, against the live rows, on every page load: a change that
  sends a sentence to the wrong skill shows up here at once. Unanswered questions are the to-do list for new help answers,
  triggers or skills. Nothing here is learned automatically: people decide, and every change is logged with its reason.
*/
type Overview = {
  ok: boolean
  skills: Array<SkillRow & { enabled: boolean; uses: number; done: number; failed: number; thumbs_up: number; thumbs_down: number; version: number;
    status: "live" | "designed"; maturity: number; spec: Record<string, unknown> }>
  synonyms: Array<{ term: string; canonical: string }>
  unmatched: Array<{ message: string; times: number; last_at: string }>
  outcomes: Record<string, number>
  cases: Record<string, number>
  corpus: Array<{ id: number; utterance: string; expect: string }>
  changes: Array<{ skill_key: string; changed_at: string; reason: string; changed_by: string }>
}

export default async function GuardiansAdminPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/admin/guardians")
  const { data } = await supabase.rpc("guardian_admin_overview", { p_days: 30 })
  const o = data as Overview | null
  if (!o?.ok) return <div className="p-6"><AccessNotice title="Guardians" reason="Only platform admins manage the Guardians." backHref="/dashboard" /></div>

  const live = o.skills.filter((s) => s.enabled)
  const synonyms = Object.fromEntries(o.synonyms.map((s) => [s.term, s.canonical]))
  const results = o.corpus.map((c) => {
    const ranked = match(c.utterance, live, synonyms)
    const got = ranked[0] && ranked[0].score >= 20 ? ranked[0].skill.key : "help"
    return { ...c, got, score: ranked[0]?.score ?? 0, pass: got === c.expect }
  })
  const passed = results.filter((r) => r.pass).length
  const total = Object.values(o.outcomes).reduce((a, b) => a + b, 0)

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Guardians</h1>
          <p className="text-sm text-muted-foreground">Deterministic: every answer comes from these rows. Last 30 days.</p>
        </div>
        <Button asChild variant="outline"><Link href="/dashboard/support/desk">Support desk</Link></Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription>Turns</CardDescription><CardTitle className="text-2xl">{total}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Done or opened a page</CardDescription><CardTitle className="text-2xl">{(o.outcomes.done ?? 0) + (o.outcomes.link ?? 0)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>No answer (to fix)</CardDescription><CardTitle className="text-2xl">{o.outcomes.unmatched ?? 0}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Open cases</CardDescription><CardTitle className="text-2xl">{(o.cases.open ?? 0) + (o.cases.in_progress ?? 0) + (o.cases.waiting_on_member ?? 0)}</CardTitle></CardHeader></Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Test sentences: {passed} of {results.length} pass</CardTitle>
          <CardDescription>Each sentence must reach its skill. Add one whenever you fix a miss, so it stays fixed.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <CorpusForm skills={o.skills.map((s) => s.key)} />
          <table className="w-full">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Sentence</th><th>Should go to</th><th>Goes to</th><th></th></tr></thead>
            <tbody>
              {results.sort((a, b) => Number(a.pass) - Number(b.pass)).map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="py-1">{r.utterance}</td><td>{r.expect}</td>
                  <td>{r.pass ? <Badge variant="secondary">{r.got}</Badge> : <Badge variant="destructive">{r.got} ({r.score})</Badge>}</td>
                  <td><CorpusRemove utterance={r.utterance} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Questions with no good answer</CardTitle>
          <CardDescription>Fix each by adding a help answer, a trigger word or a synonym, then add it as a test sentence. Under-18s&apos; messages are never shown.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {o.unmatched.length === 0 && <p className="text-muted-foreground">None in the last 30 days.</p>}
          {o.unmatched.map((u) => (
            <div key={u.message} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              <span>&quot;{u.message}&quot; <span className="text-xs text-muted-foreground">× {u.times}</span></span>
              <CorpusForm skills={o.skills.map((s) => s.key)} utterance={u.message} />
            </div>
          ))}
          <p className="text-xs"><Link className="underline" href="/dashboard/admin/help">Write a help answer</Link></p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Skills</CardTitle><CardDescription>What each Guardian can do, and how often it works.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-1">Skill</th><th>Does</th><th>Uses</th><th>Done</th><th>Failed</th><th>👍/👎</th><th>v</th><th></th></tr>
            </thead>
            <tbody>
              {o.skills.filter((s) => s.status === "live").map((s) => (
                <tr key={s.key} className={`border-t align-top ${s.enabled ? "" : "opacity-50"}`}>
                  <td className="py-2"><p className="font-medium">{s.title}</p><p className="text-xs text-muted-foreground">{s.key}{s.enabled ? "" : " (off)"}</p></td>
                  <td className="text-xs">{s.kind}{s.target ? `: ${s.target}` : ""}<br />{s.authority}{s.requires_sign_in ? ", signed in" : ""}</td>
                  <td>{s.uses}</td><td>{s.done}</td><td>{s.failed}</td><td>{s.thumbs_up}/{s.thumbs_down}</td><td>{s.version}</td>
                  <td className="min-w-[220px]"><SkillEditor skill={s} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Designed skills ({o.skills.filter((s) => s.status === "designed").length})</CardTitle>
          <CardDescription>Written up and switched off. When a partner needs one, build its functions from the spec, then switch it to live. Public list: <Link className="underline" href="/capabilities">/capabilities</Link>.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {o.skills.filter((s) => s.status === "designed").map((s) => (
            <details key={s.key} className="border-t pt-2">
              <summary className="cursor-pointer"><span className="font-medium">{s.title}</span> <span className="text-xs text-muted-foreground">{s.key} · {s.kind} {s.target ?? ""} · {s.authority}</span></summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{JSON.stringify(s.spec, null, 2)}</pre>
            </details>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Synonyms</CardTitle><CardDescription>Words people use, mapped to the words skills listen for.</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <SynonymForm />
          <p className="text-xs text-muted-foreground">{o.synonyms.map((y) => `${y.term} → ${y.canonical}`).join(" · ")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Change log</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {o.changes.length === 0 && <p className="text-muted-foreground">No changes yet.</p>}
          {o.changes.map((c, i) => <p key={i}>{new Date(c.changed_at).toLocaleString()} · {c.changed_by} · {c.skill_key}: {c.reason}</p>)}
        </CardContent>
      </Card>
    </div>
  )
}
