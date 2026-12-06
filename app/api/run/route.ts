import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import { createClient } from "@/lib/supabase/server";
import { manifestFor } from "@/lib/grounding/manifest";
import { Session, gate } from "@/lib/grounding/gate";
import { guardIdentity } from "@/lib/grounding/identity";
import { ralphSystemPrompt, auditPrompt } from "@/lib/grounding/prompt";
import { persistTurn, readThread } from "@/lib/ralph/transcript";
import { RALPH_TOOL_DEFINITIONS, RALPH_TOOL_NAMES, runRalphTool } from "@/lib/ralph/tools";
import { MAX_TOOL_CALLS, historyToMessages, runLoop, type LoopEvent, type Message, type ModelRequest, type ModelResponse } from "@/lib/ralph/loop";
import { costOf, levelFor, monthToDate, type Budget } from "@/lib/ralph/budget";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/*
  Ralph — the in-product concierge. RALPH_BLUEPRINT Phase 1: the brain loop.

  History of this route, briefly, because each fix is still load-bearing:
    - 2026-11-17: authenticated (requireAdmin), a real model id, max_tokens,
      the anthropic-version header. It had probably never answered.
    - The prompt is GENERATED from the tool manifest, and every answer passes
      a code-based grounding gate (lib/grounding/gate.ts) before anyone sees
      it. A firmer instruction was not the fix; see
      majh-foundry/03-deliverables/ralph/GROUNDING_FINDING.md.
    - 2026-11-22: every turn is persisted, including the ones the gate refuses.
    - 2026-12-02: the brain loop. Ralph calls tools in a bounded loop
      (lib/ralph/loop.ts) instead of being handed the whole schema up front.
      The old route sent all 274 tables' columns and every RLS policy —
      about 236,000 characters — with every question. Now he reads what the
      question needs.

  Authority: every tool runs with the signed-in person's session (the cookie
  client below), never a service role. Ralph can read and propose only what
  that person could; the intent kernel refuses to commit his proposals
  without a person's recorded decision.

  Grounding (§5.3) is the gate, in code, after the loop — not a second model
  pass asking the model whether it grounded itself. A model checking a model
  is the mechanism that produced the payout-cron answer.

  Response: JSON by default (the existing chat client). With
  `Accept: text/event-stream`, the same turn streams events — tool_call,
  tool_result, proposal, then answer — so a UI can show tool activity and
  render approval cards as they happen.
*/

const { capabilities, unspecified } = manifestFor([...RALPH_TOOL_NAMES]);
const SYSTEM_PROMPT = ralphSystemPrompt(capabilities);

const TIMEZONE = process.env.RALPH_TIMEZONE ?? "America/New_York";

/** Working notes for the loop. Not the SOUL — that is verbatim in prompt.ts. */
function operatingNotes(now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return `HOW YOU WORK IN THIS TURN
Today is ${today} (${TIMEZONE}). Resolve relative dates ("Friday") from this.
You may make at most ${MAX_TOOL_CALLS} tool calls in one turn. Plan them.
To change anything, call read_intent_catalogue for the exact fields and the
tenant_id, then propose_intent. Then say plainly that it is proposed and
waiting for a person to approve it in the inbox. Never say it is done.
Asked whether something went through, call query_intents. Do not answer
from memory of earlier turns: earlier turns tell you what was said, not
what is true now.
Asked about enquiries or leads, call read_enquiries. To route one, propose
enquiry.triage with its id: crm for a real lead (say why: sponsor, partner,
booking), spam for junk, dismiss for anything real that needs no record.
To award points, call find_player for the user_id (ask if several match),
then propose loyalty.earn with the points and a short reason. 100 points =
$1. It is four-eyes: tell the person that someone OTHER than them must
approve it in the inbox.
If nothing in the catalogue fits a request (an order, a payment), say so
plainly and do not stretch another intent to cover it.
If a request is missing something you need (which tenant, a date, how many
guests), ask ONE short question instead of guessing.
If a tool returns an error, say so. Never invent a result.`;
}

// Boot guard: a prompt that names a tool this deployment does not have is a
// bug, and it should be loud here rather than quiet in an answer. Audits the
// whole system text, operating notes included.
const audit = auditPrompt(`${SYSTEM_PROMPT}\n${operatingNotes()}`, capabilities);

type TurnPayload = Record<string, unknown>;

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  if (!audit.ok) {
    return NextResponse.json(
      { error: "Prompt audit failed", claimedButNotWired: audit.claimedButNotWired },
      { status: 500 }
    );
  }

  // Trimmed: a key pasted into Vercel with a trailing newline or space is
  // otherwise rejected as "invalid x-api-key".
  const apiKey = process.env.CLAUDE_API_KEY?.trim().replace(/^["']|["']$/g, "");
  if (!apiKey) {
    return NextResponse.json({ error: "CLAUDE_API_KEY is not configured" }, { status: 503 });
  }

  let task: string;
  let conversationId: string | undefined;
  try {
    const body = await req.json();
    task = String(body?.task ?? "").trim();
    const raw = body?.conversationId;
    conversationId = typeof raw === "string" && raw.length > 0 ? raw : undefined;
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }
  if (!task) return NextResponse.json({ error: "A task is required" }, { status: 400 });

  const supabase = await createClient();
  const model = process.env.CLAUDE_MODEL ?? "claude-sonnet-5";
  const userId = auth.user.id;

  /*
    Spend cap (§5.4). Checked before any model call. At 100% Ralph declines
    until the next month rather than spending past the cap. Unpriced (no
    prices configured) is metered and reported, not enforced.
  */
  const budget: Budget = await monthToDate(supabase);
  if (budget.level === "100") {
    return NextResponse.json(
      {
        error: "Ralph's monthly budget is used up",
        detail: `Spent $${budget.spentUsd?.toFixed(2)} of $${budget.capUsd.toFixed(2)} in ${budget.month}. Raise RALPH_MONTHLY_BUDGET_USD or wait for next month.`,
        budget,
      },
      { status: 429 }
    );
  }

  const wantsStream = (req.headers.get("accept") ?? "").includes("text/event-stream");

  async function runTurn(emit: (e: LoopEvent) => void): Promise<{ status: number; body: TurnPayload }> {
    // Hydrate the thread (§ Phase 2 groundwork): what was said before, as text.
    let history: Message[] = [];
    if (conversationId) {
      const thread = await readThread(supabase, conversationId);
      if (thread.ok) history = historyToMessages(thread.messages);
    }
    const last = history[history.length - 1];
    const messages: Message[] =
      last && last.role === "user" && typeof last.content === "string"
        ? [...history.slice(0, -1), { role: "user", content: `${last.content}\n\n${task}` }]
        : [...history, { role: "user", content: task }];

    const conversationKey = conversationId ?? crypto.randomUUID();
    const system = `${SYSTEM_PROMPT}\n${operatingNotes()}`;

    const callModel = async (r: ModelRequest): Promise<ModelResponse> => {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": apiKey!,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          system,
          // Tools are always declared — the history holds tool blocks, and
          // the API requires their definitions. At the cap, tool_choice
          // "none" forces a text answer instead.
          tools: RALPH_TOOL_DEFINITIONS,
          tool_choice: { type: r.toolChoice },
          messages: r.messages,
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        throw Object.assign(new Error(
          res.status === 401
            ? "Anthropic rejected CLAUDE_API_KEY. In Vercel, replace it with a key from console.anthropic.com (it starts sk-ant-api), then redeploy."
            : "Model request failed"
        ), { status: res.status, detail: detail.slice(0, 500) });
      }
      return (await res.json()) as ModelResponse;
    };

    let loop;
    try {
      loop = await runLoop({
        messages,
        callModel,
        runTool: (name, input) => runRalphTool(name, input, { db: supabase, userId, conversationKey }),
        emit,
      });
    } catch (e: any) {
      return {
        status: 502,
        body: { error: e?.message ?? "Model request failed", status: e?.status, detail: e?.detail },
      };
    }

    // The evidence ledger, built from what the tools actually returned.
    const session = new Session(capabilities);
    for (const c of loop.calls) session.record({ tool: c.tool, input: c.input, ok: c.ok, output: c.output });

    // Identity first, then grounding — both outside the model.
    const identity = guardIdentity(loop.draft, "ralph");
    const afterIdentity = identity.clean ? loop.draft : identity.text;
    const verdict = gate(afterIdentity, session);
    const answer = verdict.allowed ? afterIdentity : verdict.replacement;

    const turnCost = costOf(loop.inputTokens, loop.outputTokens);
    const usage = {
      input_tokens: loop.inputTokens,
      output_tokens: loop.outputTokens,
      cost_usd: turnCost,
      tool_calls: loop.toolCalls,
      rounds: loop.rounds,
    };

    const transcript = await persistTurn(
      supabase,
      userId,
      {
        task,
        answer,
        calls: session.calls,
        verdict,
        identityViolations: identity.clean ? undefined : identity.violations,
        withheld: verdict.allowed ? undefined : afterIdentity,
        model,
        usage,
      },
      conversationId
    );

    const spentAfter = budget.spentUsd === null || turnCost === null ? null : budget.spentUsd + turnCost;

    return {
      status: 200,
      body: {
        result: answer,
        conversationId: transcript.conversationId,
        transcript: transcript.ok ? { saved: true } : { saved: false, reason: transcript.reason },
        grounding: {
          allowed: verdict.allowed,
          claims: verdict.claims.map((c) => c.why),
          evidence: verdict.allowed ? verdict.citedEvidence : [],
          reason: verdict.allowed ? undefined : verdict.reason,
          identityReplaced: identity.clean ? undefined : identity.violations,
          withheld: verdict.allowed ? undefined : afterIdentity,
          unspecifiedTools: unspecified.length ? unspecified : undefined,
        },
        // From the tool results, not from the model's account of them. If
        // the text and the queue disagree, the queue is right.
        proposals: loop.proposals.map((p) => ({
          id: p.id,
          intent_type: p.intent_type,
          tenant_id: p.tenant_id,
          status: p.status,
          payload: p.payload,
          rationale: p.rationale,
          problems: p.validation?.problems ?? [],
        })),
        tools: loop.calls.map((c) => ({ tool: c.tool, ok: c.ok })),
        stop: loop.stop,
        usage,
        budget: { ...budget, spentUsd: spentAfter, level: levelFor(spentAfter, budget.capUsd) },
      },
    };
  }

  if (!wantsStream) {
    const { status, body } = await runTurn(() => {});
    return NextResponse.json(body, { status });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      try {
        const { status, body } = await runTurn((e) => send(e.type, e));
        send(status === 200 ? "answer" : "error", { status, ...body });
      } catch (e: any) {
        send("error", { status: 500, error: e?.message ?? "Ralph failed" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
