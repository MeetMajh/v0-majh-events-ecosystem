// Run: npx tsx --tsconfig tsconfig.json scripts/ralph-loop.test.ts
// Drives the REAL loop (lib/ralph/loop.ts) with a scripted model and fake tools,
// then the real grounding gate. No network, no database, no model key.
import assert from "node:assert/strict"
import { MAX_TOOL_CALLS, historyToMessages, runLoop, type Block, type ModelRequest, type ModelResponse } from "@/lib/ralph/loop"
import { manifestFor } from "@/lib/grounding/manifest"
import { Session, gate } from "@/lib/grounding/gate"
import { RALPH_TOOL_NAMES } from "@/lib/ralph/tools"

let passed = 0
const t = async (name: string, fn: () => unknown | Promise<unknown>) => {
  await fn()
  passed++
  console.log("ok -", name)
}

const CB = "7ae8cf09-ac9e-4d27-a976-76448f362c75"
const use = (id: string, name: string, input: unknown): Block => ({ type: "tool_use", id, name, input })
const text = (s: string): Block => ({ type: "text", text: s })
const toolTurn = (...blocks: Block[]): ModelResponse => ({ content: blocks, stop_reason: "tool_use", usage: { input_tokens: 100, output_tokens: 20 } })
const endTurn = (s: string): ModelResponse => ({ content: [text(s)], stop_reason: "end_turn", usage: { input_tokens: 120, output_tokens: 40 } })

/** A model that plays back a script and records every request it was sent. */
function scripted(script: ModelResponse[]) {
  const requests: ModelRequest[] = []
  let i = 0
  return {
    requests,
    callModel: async (req: ModelRequest) => {
      requests.push({ ...req, messages: JSON.parse(JSON.stringify(req.messages)) })
      const r = script[Math.min(i, script.length - 1)]
      i++
      return r
    },
  }
}

const proposed = (id = "i-1") => ({
  ok: true,
  content: JSON.stringify({ intent_id: id, status: "proposed", note: "Waiting in the approval queue. Nothing has changed yet." }),
  intent: { id, tenant_id: CB, intent_type: "booking.open", status: "proposed", payload: { guest_count: 6 }, rationale: "asked", validation: { ok: true, problems: [], stage: "domain" } } as any,
})

async function main() {
  // ---------------------------------------------------------------- the brief's test 1
  await t("book a VIP table: catalogue -> propose -> answer, every tool_use answered in order", async () => {
    const m = scripted([
      toolTurn(use("tu1", "read_intent_catalogue", {})),
      toolTurn(use("tu2", "propose_intent", { tenant_id: CB, type: "booking.open", payload: { client_name: "VIP table", event_date: "2026-12-04", guest_count: 6 }, rationale: "asked for a VIP table for 6 on Friday" })),
      endTurn("I've proposed booking.open for 6 guests on Friday 4 December at CarBar. It is waiting for your approval in the inbox; nothing has changed yet."),
    ])
    const ran: string[] = []
    const out = await runLoop({
      messages: [{ role: "user", content: "Book a VIP table for 6 at CarBar Friday." }],
      callModel: m.callModel,
      runTool: async (name) => {
        ran.push(name)
        return name === "propose_intent" ? proposed() : { ok: true, content: JSON.stringify({ intent_types: [], your_tenants: [] }) }
      },
    })
    assert.deepEqual(ran, ["read_intent_catalogue", "propose_intent"])
    assert.equal(out.stop, "end_turn")
    assert.equal(out.toolCalls, 2)
    assert.equal(out.rounds, 3)
    assert.equal(out.proposals.length, 1)
    assert.equal(out.inputTokens, 320)
    // The third request must carry: user, assistant(tool_use tu1), user(tool_result tu1), assistant(tool_use tu2), user(tool_result tu2)
    const third = m.requests[2].messages
    assert.deepEqual(third.map((x) => x.role), ["user", "assistant", "user", "assistant", "user"])
    assert.equal((third[2].content as Block[])[0].tool_use_id, "tu1")
    assert.equal((third[4].content as Block[])[0].tool_use_id, "tu2")
    assert.ok(m.requests.every((r) => r.toolChoice === "auto"))
  })

  // ---------------------------------------------------------------- the brief's test 2
  await t("'did it go through?': prior turns reach the model and it reads the queue, not memory", async () => {
    const history = historyToMessages([
      { sender: "user", content: "Book a VIP table for 6 at CarBar Friday." },
      { sender: "assistant", content: "I've proposed booking.open for 6. It is waiting for your approval." },
    ])
    const m = scripted([
      toolTurn(use("q1", "query_intents", { tenant_id: CB, limit: 5 })),
      endTurn("It's proposed, not committed. It is still waiting for someone to approve it."),
    ])
    const out = await runLoop({
      messages: [...history, { role: "user", content: "Did it go through?" }],
      callModel: m.callModel,
      runTool: async () => ({ ok: true, content: JSON.stringify({ intents: [{ id: "i-1", status: "proposed" }] }) }),
    })
    assert.deepEqual(m.requests[0].messages.map((x) => x.role), ["user", "assistant", "user"])
    assert.match(String(m.requests[0].messages[1].content), /proposed booking\.open/)
    assert.equal(out.calls[0].tool, "query_intents")
    assert.match(out.draft, /proposed, not committed/)
  })

  // ---------------------------------------------------------------- the cap
  await t(`the cap: after ${MAX_TOOL_CALLS} tool calls the model is forced to answer (tool_choice none)`, async () => {
    const m = scripted([
      ...Array.from({ length: 10 }, (_, k) => toolTurn(use(`c${k}`, "query_intents", {}))),
    ])
    // After the cap, the scripted model would keep asking; the loop must stop anyway.
    const out = await runLoop({
      messages: [{ role: "user", content: "loop forever" }],
      callModel: async (req) => {
        const r = await m.callModel(req)
        return req.toolChoice === "none" ? endTurn("Here is what I found.") : r
      },
      runTool: async () => ({ ok: true, content: "{}" }),
    })
    assert.equal(out.toolCalls, MAX_TOOL_CALLS)
    assert.equal(out.stop, "cap")
    assert.equal(m.requests[m.requests.length - 1].toolChoice, "none")
    assert.equal(m.requests.filter((r) => r.toolChoice === "none").length, 1)
    assert.match(out.draft, /limit of 5 tool calls/)
  })

  await t("over the cap inside one round: the excess is answered 'not run', never left dangling", async () => {
    const m = scripted([
      toolTurn(use("a", "query_intents", {}), use("b", "query_intents", {}), use("c", "query_intents", {}), use("d", "query_intents", {})),
      toolTurn(use("e", "query_intents", {}), use("f", "query_intents", {}), use("g", "query_intents", {})),
      endTurn("done"),
    ])
    let executed = 0
    const out = await runLoop({
      messages: [{ role: "user", content: "x" }],
      callModel: m.callModel,
      runTool: async () => (executed++, { ok: true, content: "{}" }),
    })
    assert.equal(executed, 5)
    const secondResults = m.requests[2].messages[4].content as Block[]
    assert.equal(secondResults.length, 3)
    assert.deepEqual(secondResults.map((r) => r.tool_use_id), ["e", "f", "g"])
    assert.deepEqual(secondResults.map((r) => Boolean(r.is_error)), [false, true, true])
    assert.equal(out.calls.filter((c) => !c.ok).length, 2)
  })

  // ---------------------------------------------------------------- honesty plumbing
  await t("a failing tool is returned to the model as an error, not a fake result", async () => {
    const m = scripted([toolTurn(use("x", "query_intents", {})), endTurn("I couldn't read the queue: permission denied.")])
    await runLoop({
      messages: [{ role: "user", content: "x" }],
      callModel: m.callModel,
      runTool: async () => ({ ok: false, content: JSON.stringify({ error: "permission denied" }) }),
    })
    const result = (m.requests[1].messages[2].content as Block[])[0]
    assert.equal(result.is_error, true)
    assert.match(String(result.content), /permission denied/)
  })

  await t("the same proposal twice in a turn is listed once", async () => {
    const m = scripted([
      toolTurn(use("p1", "propose_intent", {}), use("p2", "propose_intent", {})),
      endTurn("Proposed."),
    ])
    const out = await runLoop({ messages: [{ role: "user", content: "x" }], callModel: m.callModel, runTool: async () => proposed("same") })
    assert.equal(out.proposals.length, 1)
  })

  await t("a cut-off answer says it was cut off", async () => {
    const m = scripted([{ content: [text("Partial")], stop_reason: "max_tokens" }])
    const out = await runLoop({ messages: [{ role: "user", content: "x" }], callModel: m.callModel, runTool: async () => ({ ok: true, content: "{}" }) })
    assert.equal(out.stop, "max_tokens")
    assert.match(out.draft, /cut off/)
  })

  await t("events stream in order: tool_call, tool_result, proposal", async () => {
    const m = scripted([toolTurn(use("p", "propose_intent", {})), endTurn("ok")])
    const events: string[] = []
    await runLoop({ messages: [{ role: "user", content: "x" }], callModel: m.callModel, runTool: async () => proposed(), emit: (e) => events.push(e.type) })
    assert.deepEqual(events, ["tool_call", "tool_result", "proposal"])
  })

  // ---------------------------------------------------------------- history
  await t("history: text only, oldest first, merged by role, starts with the user", () => {
    const h = historyToMessages([
      { sender: "assistant", content: "orphan answer" },
      { sender: "user", content: "a" },
      { sender: "user", content: "b" },
      { sender: "assistant", content: "c" },
      { sender: "system", content: "ignored" },
      { sender: "assistant", content: "" },
    ])
    assert.deepEqual(h, [{ role: "user", content: "a\n\nb" }, { role: "assistant", content: "c" }])
  })

  // ---------------------------------------------------------------- the gate on loop output
  const { capabilities } = manifestFor([...RALPH_TOOL_NAMES])
  await t("gate: a count claimed with no tool call is refused", () => {
    const v = gate("There are 3 bookings in CarBar.", new Session(capabilities))
    assert.equal(v.allowed, false)
  })
  await t("gate: the same claim after query_intents succeeded is allowed", () => {
    const s = new Session(capabilities)
    s.record({ tool: "query_intents", ok: true, output: "{}" })
    assert.equal(gate("There are 3 bookings in CarBar.", s).allowed, true)
  })
  await t("gate: a proposal alone is not evidence about platform state", () => {
    const s = new Session(capabilities)
    s.record({ tool: "propose_intent", ok: true, output: "{}" })
    assert.equal(gate("There are 3 bookings in CarBar.", s).allowed, false)
  })
  await t("gate: a failed read is not evidence either", () => {
    const s = new Session(capabilities)
    s.record({ tool: "get_platform_context", ok: false, output: "{}" })
    assert.equal(gate("RLS is enabled on core.bookings.", s).allowed, false)
  })

  console.log(`\n${passed} passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
