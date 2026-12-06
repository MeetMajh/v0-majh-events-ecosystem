// Run: npx tsx --tsconfig tsconfig.json scripts/ralph-tools.test.ts
// Exercises Ralph's tool runtime against a fake Supabase client: no network, no model.
import assert from "node:assert/strict"
import { manifestFor } from "@/lib/grounding/manifest"
import { ralphSystemPrompt, auditPrompt } from "@/lib/grounding/prompt"
import { RALPH_TOOL_NAMES, RALPH_TOOL_DEFINITIONS, runRalphTool, proposalKey } from "@/lib/ralph/tools"

let passed = 0
const t = async (name: string, fn: () => unknown | Promise<unknown>) => {
  await fn()
  passed++
  console.log("ok -", name)
}

const CB = "7ae8cf09-ac9e-4d27-a976-76448f362c75"

// A fake Supabase client that records rpc calls and answers like the kernel.
function fakeDb(answer: (fn: string, args: any) => { data?: any; error?: any }) {
  const calls: { fn: string; args: any }[] = []
  return {
    calls,
    rpc: async (fn: string, args?: any) => {
      calls.push({ fn, args })
      return { data: null, error: null, ...answer(fn, args) }
    },
  } as any
}

async function main() {
  const mounted = [...RALPH_TOOL_NAMES]
  const { capabilities, unspecified } = manifestFor(mounted)
  const prompt = ralphSystemPrompt(capabilities)

  await t("every mounted tool is specified in the manifest", () => assert.deepEqual(unspecified, []))
  await t("the boot audit passes with the tool loop mounted", () => assert.equal(auditPrompt(prompt, capabilities).ok, true))
  await t("the prompt describes propose_intent and read_intent_catalogue", () => {
    assert.match(prompt, /- propose_intent:/)
    assert.match(prompt, /- read_intent_catalogue:/)
  })
  await t("the prompt still describes no unmounted tool (read_file, introspect_schema)", () => {
    assert.doesNotMatch(prompt, /- read_file:/)
    assert.doesNotMatch(prompt, /- introspect_schema:/)
  })
  await t("the four mounted tools are exactly the registry", () =>
    assert.deepEqual([...RALPH_TOOL_NAMES].sort(), ["find_player", "get_platform_context", "propose_intent", "query_intents", "read_enquiries", "read_intent_catalogue"]))

  await t("get_platform_context refuses counts without named tables", async () => {
    const out = await runRalphTool("get_platform_context", { scope: ["counts"] }, { db: fakeDb(() => ({})), userId: "u", conversationKey: "c" })
    assert.equal(out.ok, false)
    assert.match(out.content, /counts need `tables`/)
  })
  await t("get_platform_context refuses things that are not table names", async () => {
    const out = await runRalphTool("get_platform_context", { scope: ["counts"], tables: ["bookings; drop table x"] }, { db: fakeDb(() => ({})), userId: "u", conversationKey: "c" })
    assert.equal(out.ok, false)
  })
  await t("get_platform_context counts under the caller's client, and a failed count is an error, never -1", async () => {
    const seen: string[] = []
    const db = {
      from: (table: string) => ({
        select: async () => {
          seen.push(table)
          return table === "core_secret" ? { count: null, error: { message: "permission denied" } } : { count: 7, error: null }
        },
      }),
      rpc: async () => ({ data: null, error: null }),
    } as any
    const out = await runRalphTool("get_platform_context", { scope: ["counts"], tables: ["bookings", "core_secret"] }, { db, userId: "u", conversationKey: "c" })
    const body = JSON.parse(out.content)
    assert.deepEqual(seen.sort(), ["bookings", "core_secret"])
    assert.deepEqual(body.counts, { bookings: 7 })
    assert.equal(body.countErrors.core_secret, "permission denied")
    assert.ok(!out.content.includes("-1"))
    assert.match(body.counts_visible_to, /signed-in person/)
  })
  await t("query_intents reads recent_intents with the caller's filters", async () => {
    const db = fakeDb((fn, args) => ({ data: [{ id: "i", status: args.p_status }] }))
    const out = await runRalphTool("query_intents", { tenant_id: CB, status: "proposed" }, { db, userId: "u", conversationKey: "c" })
    assert.equal(out.ok, true)
    assert.equal(db.calls[0].fn, "recent_intents")
    assert.equal(db.calls[0].args.p_tenant, CB)
    assert.equal(db.calls[0].args.p_status, "proposed")
  })
  await t("read_enquiries reads recent_enquiries, defaulting to the new queue", async () => {
    const db = fakeDb(() => ({ data: [{ id: "e1", status: "new" }] }))
    const out = await runRalphTool("read_enquiries", { tenant_id: CB }, { db, userId: "u", conversationKey: "c" })
    assert.equal(out.ok, true)
    assert.equal(db.calls[0].fn, "recent_enquiries")
    assert.equal(db.calls[0].args.p_tenant, CB)
    assert.equal(db.calls[0].args.p_status, "new")
    assert.equal(JSON.parse(out.content).count, 1)
    const bad = await runRalphTool("read_enquiries", { tenant_id: "nope" }, { db, userId: "u", conversationKey: "c" })
    assert.equal(bad.ok, false)
  })
  await t("find_player searches username and display name, and refuses filter syntax", async () => {
    const seen: string[] = []
    const q: any = {
      select: () => q,
      or: (f: string) => { seen.push(f); return q },
      limit: async () => ({ data: [{ id: "p1", username: "ace_99" }], error: null }),
    }
    const db: any = { from: (t: string) => { seen.push(t); return q } }
    const out = await runRalphTool("find_player", { query: "ace_99" }, { db, userId: "u", conversationKey: "c" })
    assert.equal(out.ok, true)
    assert.equal(seen[0], "profiles")
    assert.equal(seen[1], "username.ilike.*ace\\_99*,display_name.ilike.*ace\\_99*")
    assert.equal(JSON.parse(out.content).count, 1)
    assert.ok(!out.content.includes("points_balance"))
    const bad = await runRalphTool("find_player", { query: "a),id.eq.x" }, { db, userId: "u", conversationKey: "c" })
    assert.equal(bad.ok, false)
  })
  await t("tool definitions and manifest names agree", () =>
    assert.deepEqual(RALPH_TOOL_DEFINITIONS.map((d) => d.name), [...RALPH_TOOL_NAMES]))

  await t("proposal keys are stable across key order and fit the kernel's 8-200 limit", () => {
    const a = proposalKey("u", "c", CB, "booking.open", { a: 1, b: { y: 2, x: 1 } })
    const b = proposalKey("u", "c", CB, "booking.open", { b: { x: 1, y: 2 }, a: 1 })
    assert.equal(a, b)
    assert.ok(a.length >= 8 && a.length <= 200 && /^[A-Za-z0-9._:-]+$/.test(a))
    assert.notEqual(a, proposalKey("u", "other-conversation", CB, "booking.open", { a: 1, b: { y: 2, x: 1 } }))
  })

  await t("propose_intent always proposes as the agent ralph, on channel ralph, with the rationale", async () => {
    const db = fakeDb((fn, args) => ({
      data: {
        id: "11111111-1111-1111-1111-111111111111", tenant_id: args.p_tenant, intent_type: args.p_type,
        status: "proposed", payload: args.p_payload, rationale: args.p_rationale,
        validation: { ok: true, problems: [], stage: "domain" },
      },
    }))
    const out = await runRalphTool("propose_intent", {
      tenant_id: CB, type: "booking.open",
      payload: { client_name: "Henderson", event_date: "2027-01-08" },
      rationale: "The founder asked for a table for the Hendersons on Friday.",
    }, { db, userId: "u1", conversationKey: "c1" })
    assert.equal(out.ok, true)
    assert.equal(out.intent?.status, "proposed")
    const call = db.calls[0]
    assert.equal(call.fn, "propose_intent")
    assert.equal(call.args.p_actor_kind, "agent")
    assert.equal(call.args.p_agent_name, "ralph")
    assert.equal(call.args.p_channel, "ralph")
    assert.match(call.args.p_idempotency_key, /^ralph:[0-9a-f]{48}$/)
    assert.match(JSON.parse(out.content).note, /Nothing has changed yet/)
  })

  await t("propose_intent without a rationale never reaches the database", async () => {
    const db = fakeDb(() => ({}))
    const out = await runRalphTool("propose_intent", {
      tenant_id: CB, type: "booking.open", payload: {}, rationale: "  ",
    }, { db, userId: "u1", conversationKey: "c1" })
    assert.equal(out.ok, false)
    assert.equal(db.calls.length, 0)
  })

  await t("a refusal from the database comes back as an error the model can report", async () => {
    const db = fakeDb(() => ({ error: { message: "you do not hold manage_bookings", code: "42501" } }))
    const out = await runRalphTool("propose_intent", {
      tenant_id: CB, type: "booking.open", payload: { client_name: "X", event_date: "2027-01-08" }, rationale: "asked",
    }, { db, userId: "u1", conversationKey: "c1" })
    assert.equal(out.ok, false)
    assert.equal(JSON.parse(out.content).kind, "forbidden")
  })

  await t("a validation rejection is returned with its problems, as a successful call", async () => {
    const db = fakeDb((_fn, args) => ({
      data: { id: "2", tenant_id: args.p_tenant, intent_type: args.p_type, status: "rejected",
              validation: { ok: false, problems: ["event_date is in the past"], stage: "domain" } },
    }))
    const out = await runRalphTool("propose_intent", {
      tenant_id: CB, type: "booking.open", payload: { client_name: "X", event_date: "2020-01-01" }, rationale: "asked",
    }, { db, userId: "u1", conversationKey: "c1" })
    assert.equal(out.ok, true)
    const body = JSON.parse(out.content)
    assert.equal(body.status, "rejected")
    assert.deepEqual(body.validation.problems, ["event_date is in the past"])
  })

  await t("read_intent_catalogue returns the catalogue and the caller's tenants", async () => {
    const db = fakeDb((fn) => fn === "intent_catalogue"
      ? { data: [{ key: "booking.open" }, { key: "booking.advance" }] }
      : { data: [{ tenant_id: CB, slug: "carbar", role: "owner" }] })
    const out = await runRalphTool("read_intent_catalogue", {}, { db, userId: "u1", conversationKey: "c1" })
    const body = JSON.parse(out.content)
    assert.equal(out.ok, true)
    assert.equal(body.intent_types.length, 2)
    assert.equal(body.your_tenants[0].slug, "carbar")
    assert.deepEqual(db.calls.map((c: any) => c.fn).sort(), ["intent_catalogue", "my_tenants"])
  })

  await t("there is no tool that decides or commits", () => {
    for (const name of RALPH_TOOL_NAMES) assert.doesNotMatch(name, /decide|approve|commit/)
  })

  await t("an unknown tool name is refused", async () => {
    const out = await runRalphTool("decide_intent", { id: "x" }, { db: fakeDb(() => ({})), userId: "u", conversationKey: "c" })
    assert.equal(out.ok, false)
  })

  console.log(`\n${passed} passed`)
}

main().catch((e) => { console.error(e); process.exit(1) })
