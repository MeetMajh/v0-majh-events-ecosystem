import { ShieldAlert, Globe, Clock, Users, Swords, Ticket, Radio, FileText, Megaphone } from "lucide-react"
import { Badge } from "@/components/ui/badge"

/*
  Renders a tournament review (migration 148, D-040). The public review holds counts, timings and broadcast
  figures only. The internal review is marked SENSITIVE - INTERNAL USE ONLY on screen and on paper.
*/

type Review = {
  ok: boolean
  classification: "public" | "sensitive_internal"
  notice: string
  generated_at: string
  review: Record<string, any>
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value ?? "—"}</div>
    </div>
  )
}

function Section({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Icon className="h-5 w-5 text-primary" /> {title}
      </h2>
      {children}
    </section>
  )
}

const money = (cents: number | null | undefined, currency = "usd") =>
  cents == null ? "—" : new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(cents / 100)

export function TournamentReviewView({ data }: { data: Review }) {
  const r = data.review
  const sensitive = data.classification === "sensitive_internal"
  const e = r.event ?? {}
  return (
    <div className="space-y-8">
      <div
        className={
          sensitive
            ? "flex items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/10 p-4 text-destructive"
            : "flex items-start gap-3 rounded-lg border p-4 text-muted-foreground"
        }
      >
        {sensitive ? <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" /> : <Globe className="mt-0.5 h-5 w-5 shrink-0" />}
        <div>
          <p className="font-semibold">{sensitive ? "SENSITIVE — INTERNAL USE ONLY" : "Public summary"}</p>
          <p className="text-sm">{data.notice}</p>
          <p className="mt-1 text-xs opacity-75">Generated {new Date(data.generated_at).toLocaleString()}</p>
        </div>
      </div>

      <Section icon={Clock} title="Event">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Game" value={e.game} />
          <Stat label="Format" value={e.format} />
          <Stat label="Rounds played" value={e.rounds_played} />
          <Stat label="Duration" value={e.duration_minutes != null ? `${Math.floor(e.duration_minutes / 60)}h ${e.duration_minutes % 60}m` : null} />
          <Stat label="Avg. round" value={e.average_round_minutes != null ? `${e.average_round_minutes} min` : null} />
          <Stat label="Announcements" value={r.announcements} />
          <Stat label="Round overrides" value={r.round_overrides} />
          <Stat label="Status" value={e.status} />
        </div>
      </Section>

      <Section icon={Users} title="Players">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Stat label="Registered" value={r.players?.registered} />
          <Stat label="Checked in" value={r.players?.checked_in} />
          <Stat label="Dropped" value={r.players?.dropped} />
          <Stat label="Disqualified" value={r.players?.disqualified} />
          <Stat label="Didn't check in" value={r.players?.did_not_check_in} />
        </div>
      </Section>

      <Section icon={Swords} title="Matches">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Total" value={r.matches?.total} />
          <Stat label="Confirmed" value={r.matches?.confirmed} />
          <Stat label="Agreed by players" value={r.matches?.agreed_by_players} />
          <Stat label="Disputed" value={r.matches?.disputed} />
          <Stat label="Organizer rulings" value={r.matches?.organizer_rulings} />
          <Stat label="Draws" value={r.matches?.draws} />
          <Stat label="Byes" value={r.matches?.byes} />
          <Stat label="Decklists" value={`${r.decklists?.submitted ?? 0}${r.decklists?.required ? " (required)" : ""}`} />
        </div>
      </Section>

      <Section icon={Ticket} title="Tickets">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Opened" value={r.tickets?.total} />
          <Stat label="Resolved" value={r.tickets?.resolved} />
          <Stat label="Median first response" value={r.tickets?.median_first_response_minutes != null ? `${r.tickets.median_first_response_minutes} min` : null} />
        </div>
        {r.tickets?.by_category && Object.keys(r.tickets.by_category).length > 0 && (
          <div className="flex flex-wrap gap-2">
            {Object.entries(r.tickets.by_category as Record<string, number>).map(([k, n]) => (
              <Badge key={k} variant="secondary">
                {k.replace(/_/g, " ")}: {n}
              </Badge>
            ))}
          </div>
        )}
      </Section>

      <Section icon={Radio} title="Broadcast">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Streams" value={r.broadcast?.streams} />
          <Stat label="Platforms" value={(r.broadcast?.platforms ?? []).join(", ") || "—"} />
          <Stat label="Featured matches" value={r.broadcast?.featured_matches} />
          <Stat label="Peak viewers" value={r.broadcast?.peak_viewers} />
          <Stat label="Chat messages" value={r.broadcast?.chat_messages} />
          <Stat label="Reactions" value={r.broadcast?.reactions} />
          <Stat label="VODs" value={`${r.broadcast?.vods ?? 0} (${r.broadcast?.vod_minutes ?? 0} min)`} />
          <Stat label="Clips" value={r.broadcast?.clips} />
        </div>
      </Section>

      {sensitive && (
        <>
          <Section icon={FileText} title="Final standings">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2">#</th>
                  <th>Player</th>
                  <th>Record</th>
                  <th>Pts</th>
                  <th>OMW%</th>
                  <th>GW%</th>
                  <th>OGW%</th>
                </tr>
              </thead>
              <tbody>
                {(r.standings ?? []).map((s: any) => (
                  <tr key={s.place + s.player} className="border-b last:border-0">
                    <td className="py-1.5">{s.place}</td>
                    <td>
                      {s.player}
                      {s.dropped ? " (dropped)" : ""}
                    </td>
                    <td>{s.record}</td>
                    <td>{s.points}</td>
                    <td>{s.omw}</td>
                    <td>{s.gw}</td>
                    <td>{s.ogw}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section icon={ShieldAlert} title="Round overrides">
            {(r.overrides ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">None: every round closed with nothing open.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {r.overrides.map((o: any, i: number) => (
                  <li key={i} className="rounded-md border p-3">
                    <span className="font-medium">Round {o.round}</span> · by {o.by ?? "unknown"} · {new Date(o.at).toLocaleString()}
                    <div className="mt-1">Reason: {o.reason}</div>
                    <div className="text-muted-foreground">
                      Open at the time: {(o.open_items ?? []).map((g: any) => `${g.label} (${g.count})`).join("; ")}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section icon={Swords} title="Disputes and rulings">
            {(r.disputes ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No disputes.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {r.disputes.map((d: any, i: number) => (
                  <li key={i}>
                    Round {d.round}, table {d.table}: final {d.final}
                    {d.ruled_by ? `, ruled by ${d.ruled_by}` : ""}. {d.reason}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section icon={Ticket} title="Ticket log">
            {(r.ticket_log ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No tickets.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {r.ticket_log.map((t: any, i: number) => (
                  <li key={i}>
                    [{t.status}] {t.title} ({t.category.replace(/_/g, " ")}, {t.severity}) from {t.reporter ?? "staff"}
                    {t.resolution ? `: ${t.resolution}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section icon={Users} title="Staff">
            <p className="text-sm">
              {(r.staff ?? []).length ? r.staff.map((s: any) => `${s.name} (${s.role === "to" ? "TO" : "moderator"})`).join(", ") : "Organizer only."}
            </p>
          </Section>

          <Section icon={Megaphone} title="Entry money">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Entry fee" value={money(r.money?.entry_fee_cents, r.money?.currency)} />
              <Stat label="Paid entries" value={r.money?.paid_entries} />
              <Stat label="Gross" value={money(r.money?.gross_cents, r.money?.currency)} />
              <Stat label="Refunded" value={money(r.money?.refunded_cents, r.money?.currency)} />
              <Stat label="Platform fees" value={money(r.money?.platform_fees_cents, r.money?.currency)} />
              <Stat label="Prize pool" value={money(r.money?.prize_pool_cents, r.money?.currency)} />
            </div>
          </Section>
        </>
      )}
    </div>
  )
}
