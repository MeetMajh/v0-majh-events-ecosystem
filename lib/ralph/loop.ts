import type { Intent } from "@/lib/reflexive/intents"
import type { ToolOutcome } from "@/lib/ralph/tools"

/*
  Ralph's brain loop — RALPH_BLUEPRINT §7 Phase 1: "multi-pass loop (Ralph can
  call multiple tools in a single conversation turn, capped at 5 tool calls
  to prevent runaway)".

  A state machine over one message array:

    user → model → [tool_use?] → execute → tool_result → model → … → text

  The model never touches the database. It REQUESTS tools; this loop runs
  them through the registry with the caller's session and hands the results
  back. Hand-rolled on the Messages API's native tool_use / tool_result
  blocks — no framework, readable on one screen (§3).

  Three rules that make it a loop rather than a toy:
    1. The assistant turn, tool_use blocks included, is appended BEFORE the
       results. Every tool_use gets exactly one tool_result, or the API
       rejects the next call.
    2. Results go back in a user-role message — the API's contract.
    3. It ends on the model's own end_turn, or at the cap. At the cap the
       model gets one last call with tool_choice "none" so the person gets
       an answer about what was done, not silence.

  The model call and the tool runner are passed in, so this exact code is
  what the tests drive with a scripted model (scripts/ralph-loop.test.ts).
*/

export const MAX_TOOL_CALLS = 5

export type Block = { type: string; [k: string]: unknown }
export type Message = { role: "user" | "assistant"; content: string | Block[] }

export type ModelRequest = {
  messages: Message[]
  /** "none" forces a text answer: used once the tool-call cap is reached. */
  toolChoice: "auto" | "none"
}

export type ModelResponse = {
  content: Block[]
  stop_reason: string | null
  usage?: { input_tokens?: number; output_tokens?: number }
}

export type LoopEvent =
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "tool_result"; name: string; ok: boolean }
  | { type: "proposal"; intent: Intent }

export type CallRecord = { tool: string; input: unknown; ok: boolean; output: string }

export type LoopResult = {
  draft: string
  stop: "end_turn" | "cap" | "max_tokens" | "other"
  rounds: number
  toolCalls: number
  inputTokens: number
  outputTokens: number
  calls: CallRecord[]
  proposals: Intent[]
}

const textOf = (content: Block[]) =>
  content
    .filter((b) => b?.type === "text")
    .map((b) => String(b.text ?? ""))
    .join("\n")
    .trim()

export async function runLoop(opts: {
  messages: Message[]
  callModel: (req: ModelRequest) => Promise<ModelResponse>
  runTool: (name: string, input: unknown) => Promise<ToolOutcome>
  emit?: (e: LoopEvent) => void
  maxToolCalls?: number
}): Promise<LoopResult> {
  const max = opts.maxToolCalls ?? MAX_TOOL_CALLS
  const emit = opts.emit ?? (() => {})
  const messages = [...opts.messages]
  const calls: CallRecord[] = []
  const proposals: Intent[] = []
  let toolCalls = 0
  let rounds = 0
  let inputTokens = 0
  let outputTokens = 0

  // The cap bounds tool calls, so the loop is bounded by it: at most `max`
  // rounds that execute tools, plus one final answer.
  while (true) {
    rounds += 1
    const capReached = toolCalls >= max
    const res = await opts.callModel({ messages, toolChoice: capReached ? "none" : "auto" })
    inputTokens += Number(res.usage?.input_tokens) || 0
    outputTokens += Number(res.usage?.output_tokens) || 0
    const content = Array.isArray(res.content) ? res.content : []
    const toolUses = content.filter((b) => b?.type === "tool_use")

    if (res.stop_reason !== "tool_use" || toolUses.length === 0 || capReached) {
      let draft = textOf(content)
      let stop: LoopResult["stop"] =
        res.stop_reason === "end_turn" ? "end_turn" : res.stop_reason === "max_tokens" ? "max_tokens" : "other"
      if (capReached) {
        stop = "cap"
        draft =
          (draft ? draft + "\n\n" : "") +
          `(I reached my limit of ${max} tool calls for one turn, so I stopped there.)`
      } else if (stop === "max_tokens") {
        draft = (draft ? draft + "\n\n" : "") + "(My answer was cut off at the length limit. Ask me to continue.)"
      }
      return { draft, stop, rounds, toolCalls, inputTokens, outputTokens, calls, proposals }
    }

    // Rule 1: the assistant turn goes in first, tool_use blocks and all.
    messages.push({ role: "assistant", content })

    const results: Block[] = []
    for (const use of toolUses) {
      const name = String(use.name ?? "")
      const id = String(use.id ?? "")
      if (toolCalls >= max) {
        // Over the cap within one round: answered, not run, so every
        // tool_use still has its tool_result.
        results.push({
          type: "tool_result",
          tool_use_id: id,
          content: JSON.stringify({ error: `not run: the limit of ${max} tool calls per turn was reached` }),
          is_error: true,
        })
        calls.push({ tool: name, input: use.input, ok: false, output: "not run: tool-call cap" })
        continue
      }
      toolCalls += 1
      emit({ type: "tool_call", name, input: use.input })
      const outcome = await opts.runTool(name, use.input)
      calls.push({ tool: name, input: use.input, ok: outcome.ok, output: outcome.content.slice(0, 2000) })
      emit({ type: "tool_result", name, ok: outcome.ok })
      // The same proposal twice returns the same intent (idempotency key): list it once.
      if (outcome.intent && !proposals.some((p) => p.id === outcome.intent!.id)) {
        proposals.push(outcome.intent)
        emit({ type: "proposal", intent: outcome.intent })
      }
      results.push({
        type: "tool_result",
        tool_use_id: id,
        content: outcome.content,
        ...(outcome.ok ? {} : { is_error: true }),
      })
    }

    // Rule 2: results go back as the user's turn.
    messages.push({ role: "user", content: results })
  }
}

/**
 * Prior turns of a thread, as Messages API messages: text only, oldest first,
 * consecutive same-role messages merged, starting with the user.
 *
 * Earlier tool calls are not replayed — their results may be stale. What is
 * carried forward is what was said; to know what is true now, Ralph reads
 * again (query_intents answers "did it go through?").
 */
export function historyToMessages(
  rows: { sender: string; content: string | null }[],
  maxMessages = 20,
): Message[] {
  const out: Message[] = []
  for (const row of rows.slice(-maxMessages)) {
    const role = row.sender === "user" ? "user" : row.sender === "assistant" ? "assistant" : null
    const text = (row.content ?? "").trim()
    if (!role || !text) continue
    const last = out[out.length - 1]
    if (last && last.role === role && typeof last.content === "string") {
      last.content = `${last.content}\n\n${text}`
    } else {
      out.push({ role, content: text })
    }
  }
  while (out.length && out[0].role !== "user") out.shift()
  return out
}
