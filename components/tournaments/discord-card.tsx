"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, MessageSquare } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"

/*
  The tournament's Discord (migration 172). MAJH runs the event; the organizer's server gets announcements, round
  pairings, results and a private thread per ticket, from MAJH's own bot. Replies typed in Discord come back to MAJH.
*/

type Link = {
  guild_id: string | null; guild_name: string | null; announce_channel_id: string | null; staff_channel_id: string | null
  tickets_channel_id: string | null; has_webhook: boolean; mirror_announcements: boolean; mirror_rounds: boolean
  mirror_results: boolean; ticket_threads: boolean
}
type Info = { ready: boolean; missing?: string[]; link: Link | null; channels: { id: string; name: string }[]; error: string | null }

const NONE = "__none"

export function DiscordCard({ tournamentId }: { tournamentId: string }) {
  const supabase = createClient()
  const { toast } = useToast()
  const [info, setInfo] = useState<Info | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [hook, setHook] = useState("")

  const load = useCallback(async () => {
    const r = await fetch(`/api/discord/channels?tournament=${tournamentId}`, { cache: "no-store" })
    setInfo(r.ok ? await r.json() : { ready: false, link: null, channels: [], error: (await r.json().catch(() => ({}))).error ?? "Couldn't load" })
  }, [tournamentId])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("discord")
    const msg: Record<string, string> = {
      server_added: "MAJH bot added. Now pick the channels below.", not_allowed: "Only organizers and TOs can connect Discord.",
      cancelled: "Discord sign-in was cancelled.", failed: "Discord sign-in failed. Try again.", expired: "That sign-in link expired. Try again.",
      discord_used_elsewhere: "That Discord account is already connected to another MAJH account.", no_server: "No server was chosen.",
    }
    if (q && msg[q]) toast({ title: msg[q], variant: q === "server_added" ? "default" : "destructive" })
  }, [toast])

  async function patch(p: Record<string, unknown>, done?: string) {
    setBusy(Object.keys(p)[0])
    const { data, error } = await supabase.rpc("discord_link_set", { p_tournament: tournamentId, p_patch: p })
    setBusy(null)
    const r = data as { ok: boolean; reason?: string } | null
    if (error || !r?.ok) { toast({ title: "Not saved", description: r?.reason === "bad_webhook" ? "That isn't a Discord webhook link." : error?.message, variant: "destructive" }); return }
    if (done) toast({ title: done })
    load()
  }

  async function test() {
    setBusy("test")
    const r = await fetch("/api/discord/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tournamentId }) }).then((x) => x.json())
    setBusy(null)
    toast({ title: r.ok ? "Test message sent. Check your channel." : "Test failed", description: r.reason, variant: r.ok ? "default" : "destructive" })
  }

  if (!info) return <Card><CardContent className="p-4 text-sm text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading Discord…</CardContent></Card>
  const l = info.link
  const channelPick = (key: "announce_channel_id" | "staff_channel_id" | "tickets_channel_id", label: string, hint: string) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Select value={l?.[key] ?? NONE} onValueChange={(v) => patch({ [key]: v === NONE ? "" : v }, "Saved")}>
        <SelectTrigger><SelectValue placeholder="Choose a channel" /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Not set</SelectItem>
          {info.channels.map((c) => <SelectItem key={c.id} value={c.id}>#{c.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquare className="h-4 w-4" /> Discord
          {l?.guild_id ? <Badge>Connected: {l.guild_name ?? "server"}</Badge> : l?.has_webhook ? <Badge variant="secondary">Webhook only</Badge> : <Badge variant="outline">Not connected</Badge>}
        </CardTitle>
        <CardDescription>
          MAJH stays the record. Your server gets announcements, round pairings, results and a private thread per ticket, from the MAJH bot.
          Replies typed in those threads are saved to the ticket here. Optional: players never need Discord.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {info.error && <p className="text-sm text-destructive">{info.error}</p>}
        {!info.ready ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            The MAJH Discord app isn't switched on yet, so servers can't be connected. Missing in this deployment's Vercel settings:{" "}
            <strong>{(info.missing ?? []).join(", ") || "none"}</strong>. Keys added in Vercel take effect after the next deployment.
            Until then you can paste a channel webhook below to mirror announcements, rounds and results.
          </p>
        ) : (
          <Button asChild variant={l?.guild_id ? "outline" : "default"}>
            <a href={`/api/discord/oauth/start?mode=install&tournament=${tournamentId}`}>{l?.guild_id ? "Connect a different server" : "Add the MAJH bot to your server"}</a>
          </Button>
        )}

        {l?.guild_id && info.ready && (
          <div className="grid gap-3 md:grid-cols-3">
            {channelPick("announce_channel_id", "Announcements and pairings", "Public: what players read.")}
            {channelPick("staff_channel_id", "Staff channel", "A card per ticket with Claim, Reply and Resolve.")}
            {channelPick("tickets_channel_id", "Ticket threads under", "Private threads are made here (else in the staff channel).")}
          </div>
        )}

        {l && (
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ["mirror_announcements", "Post announcements"],
              ["mirror_rounds", "Post round starts and pairings"],
              ["mirror_results", "Post final standings"],
              ["ticket_threads", "Private thread per ticket (needs the bot)"],
            ] as const).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                {label}
                <Switch checked={l[k]} disabled={busy === k} onCheckedChange={(v) => patch({ [k]: v })} />
              </label>
            ))}
          </div>
        )}

        <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">No bot? Paste a channel webhook instead</summary>
          <p className="mt-2 text-muted-foreground">In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. MAJH keeps it on the server; nobody can read it back.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Input className="max-w-md" type="password" placeholder="https://discord.com/api/webhooks/…" value={hook} onChange={(e) => setHook(e.target.value)} />
            <Button size="sm" disabled={!hook || busy === "webhook_url"} onClick={async () => { await patch({ webhook_url: hook.trim() }, "Webhook saved"); setHook("") }}>Save webhook</Button>
            {l?.has_webhook && <Button size="sm" variant="ghost" onClick={() => patch({ webhook_url: "" }, "Webhook removed")}>Remove</Button>}
          </div>
        </details>

        {(l?.guild_id || l?.has_webhook) && (
          <Button size="sm" variant="outline" onClick={test} disabled={busy === "test"}>
            {busy === "test" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send a test message
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
