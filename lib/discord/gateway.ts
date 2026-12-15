import "server-only"
import { randomUUID } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/server"
import { discordApi, discordConfig, GATEWAY_INTENTS, siteOrigin } from "@/lib/discord/core"
import { drainDiscordOutbox } from "@/lib/discord/outbox"

/*
  The Discord worker, on MAJH's own Vercel (founder decision 2026-12-14: free typing in ticket threads, no new vendor).
  A Vercel cron starts it every 9 minutes and each run lasts 10, so runs overlap. It:
    1. sends the queue (public.discord_outbox) every 2 seconds, so Discord sees MAJH within seconds;
    2. holds MAJH's bot connection to Discord (the Gateway) and saves the session in Supabase
       (public.discord_gateway_state). The next run resumes that session and Discord replays what was sent in between.
  Of all the messages Discord delivers, it acts only on those in MAJH ticket threads; everything else is dropped unread.
*/

type GwState = { session_id: string | null; resume_url: string | null; seq: number | null; holder: string | null }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function anythingLinked() {
  const { count } = await createAdminClient().from("discord_tournament_links").select("tournament_id", { count: "exact", head: true })
  return (count ?? 0) > 0
}

async function drainLoop(deadline: number, origin: string) {
  while (Date.now() < deadline) {
    try { await drainDiscordOutbox(origin) } catch (e) { console.error("[discord] drain", e) }
    await sleep(2000)
  }
}

class ThreadCache {
  private known = new Set<string>()
  private notThread = new Map<string, number>()
  private loadedAt = 0
  async has(channelId: string): Promise<boolean> {
    const db = createAdminClient()
    if (Date.now() - this.loadedAt > 30_000) {
      const { data } = await db.from("discord_ticket_threads").select("thread_id")
      this.known = new Set((data ?? []).map((r) => r.thread_id as string))
      this.loadedAt = Date.now()
    }
    if (this.known.has(channelId)) return true
    const miss = this.notThread.get(channelId)
    if (miss && Date.now() - miss < 15_000) return false
    const { data } = await db.from("discord_ticket_threads").select("thread_id").eq("thread_id", channelId).maybeSingle()
    if (data) { this.known.add(channelId); return true }
    this.notThread.set(channelId, Date.now())
    return false
  }
}

async function gatewayLoop(deadline: number, origin: string) {
  const { botToken } = discordConfig()
  if (!botToken) return
  const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket
  if (!WS) { console.error("[discord] this runtime has no WebSocket"); return }
  const db = createAdminClient()
  const me = randomUUID()
  const threads = new ThreadCache()
  const warned = new Set<string>()

  const readState = async (): Promise<GwState> => {
    const { data } = await db.from("discord_gateway_state").select("session_id, resume_url, seq, holder").eq("id", 1).maybeSingle()
    return (data as GwState) ?? { session_id: null, resume_url: null, seq: null, holder: null }
  }
  const saveState = (patch: Partial<GwState> & { heartbeat_at?: string }) =>
    db.from("discord_gateway_state").upsert({ id: 1, ...patch, updated_at: new Date().toISOString() }, { onConflict: "id" })

  async function onMessage(d: { id: string; channel_id: string; content?: string; author?: { id: string; bot?: boolean }; attachments?: { url: string }[] }) {
    if (!d.author || d.author.bot) return
    if (!(await threads.has(d.channel_id))) return
    const body = [d.content ?? "", ...(d.attachments ?? []).map((a) => a.url)].filter(Boolean).join("\n").trim()
    if (!body) return
    const { data } = await db.rpc("discord_act", { p_discord_user: d.author.id, p_action: "thread_message", p_args: { thread_id: d.channel_id, message_id: d.id, body } })
    const r = data as { ok?: boolean; reason?: string } | null
    if (r?.reason === "not_linked" && !warned.has(`${d.channel_id}:${d.author.id}`)) {
      warned.add(`${d.channel_id}:${d.author.id}`)
      await discordApi(`/channels/${d.channel_id}/messages`, { method: "POST", body: {
        content: `<@${d.author.id}> that message wasn't saved to the ticket: your Discord isn't connected to a MAJH account yet. Connect it here, then send it again: ${origin}/dashboard/profile#discord`,
        allowed_mentions: { users: [d.author.id] }, message_reference: { message_id: d.id },
      } }).catch(() => {})
    } else if (r && r.ok === false && r.reason !== "not_a_ticket_thread") {
      console.warn("[discord] thread message not saved", r)
    }
  }

  while (Date.now() < deadline - 5000) {
    const st = await readState()
    const resuming = !!(st.session_id && st.resume_url && st.seq != null)
    let url = st.resume_url
    if (!resuming) url = (await discordApi<{ url: string }>("/gateway/bot")).url
    await saveState({ holder: me })
    const ws = new WS(`${url}/?v=10&encoding=json`)
    let seq: number | null = st.seq
    let beat: ReturnType<typeof setInterval> | null = null
    let acked = true
    let lastSaved = 0

    const closed = new Promise<number>((resolve) => {
      ws.onclose = (ev) => resolve(ev.code)
      ws.onerror = () => {}
      ws.onmessage = async (ev) => {
        const p = JSON.parse(String(ev.data)) as { op: number; d: any; s: number | null; t: string | null }
        if (p.s != null) seq = p.s
        if (p.op === 10) {
          const every = p.d.heartbeat_interval as number
          setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ op: 1, d: seq })), Math.floor(every * Math.random()))
          beat = setInterval(() => {
            if (!acked) { ws.close(4009); return }   // no ack: zombie connection, reconnect and resume
            acked = false
            ws.send(JSON.stringify({ op: 1, d: seq }))
          }, every)
          ws.send(JSON.stringify(resuming
            ? { op: 6, d: { token: botToken, session_id: st.session_id, seq: st.seq } }
            : { op: 2, d: { token: botToken, intents: GATEWAY_INTENTS, properties: { os: "linux", browser: "majh-events", device: "majh-events" } } }))
        } else if (p.op === 11) {
          acked = true
          if (Date.now() - lastSaved > 15_000) { lastSaved = Date.now(); await saveState({ seq, holder: me, heartbeat_at: new Date().toISOString() }) }
        } else if (p.op === 1) {
          ws.send(JSON.stringify({ op: 1, d: seq }))
        } else if (p.op === 7) {
          ws.close(4000)                        // Discord asks us to reconnect: resume
        } else if (p.op === 9) {
          if (!p.d) await saveState({ session_id: null, resume_url: null, seq: null })   // session gone: identify afresh
          await sleep(1000 + Math.random() * 4000)
          ws.close(4000)
        } else if (p.op === 0) {
          if (p.t === "READY") {
            await saveState({ session_id: p.d.session_id, resume_url: p.d.resume_gateway_url, seq, holder: me })
          } else if (p.t === "MESSAGE_CREATE") {
            onMessage(p.d).catch((e) => console.error("[discord] message", e))
          }
          if (Date.now() - lastSaved > 5_000) { lastSaved = Date.now(); await saveState({ seq }) }
        }
      }
    })

    // hand over at the deadline without ending the session (code 4000 keeps it resumable for the next run)
    const timer = setTimeout(() => ws.readyState === 1 && ws.close(4000), Math.max(0, deadline - Date.now()))
    const code = await closed
    clearTimeout(timer)
    if (beat) clearInterval(beat)
    await saveState({ seq })
    if ([4004, 4010, 4011, 4012, 4013, 4014].includes(code)) {
      console.error(`[discord] gateway refused us (close ${code}); check the bot token and the Message Content switch in Discord's developer portal`)
      return
    }
    // a newer run took over the session: stop, it carries on
    const now = await readState()
    if (now.holder && now.holder !== me) return
    await sleep(1000)
  }
}

export async function runDiscordWorker(durationMs: number, origin?: string) {
  if (!(await anythingLinked())) return { ran: false, reason: "no tournament uses Discord yet" }
  const deadline = Date.now() + durationMs
  const site = siteOrigin(origin)
  await Promise.all([drainLoop(deadline, site), gatewayLoop(deadline, site).catch((e) => console.error("[discord] gateway", e))])
  return { ran: true }
}
