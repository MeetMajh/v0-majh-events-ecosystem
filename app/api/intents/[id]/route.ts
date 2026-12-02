import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { IntentError, cancelIntent, decideIntent, describeOutcome } from "@/lib/reflexive/intents";

export const dynamic = "force-dynamic";

/*
  Deciding is deliberately cookie-session only. A decision is the human in
  the loop; it is made by a person in the product, not by a bot holding a
  token. The database records who decided (decided_by = auth.uid()) and
  refuses a decision from anyone without the type's capability.

    POST   /api/intents/:id   { "approve": true|false, "note"?: string }
    DELETE /api/intents/:id   withdraw your own proposal
*/

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(err: unknown) {
  if (err instanceof IntentError) {
    const status = err.kind === "forbidden" ? 403 : err.kind === "conflict" ? 409 : 422;
    return NextResponse.json({ error: err.message, kind: err.kind }, { status });
  }
  console.error("[api/intents/:id]", err);
  return NextResponse.json({ error: "Internal error" }, { status: 500 });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "id must be a uuid" }, { status: 422 });
  if (req.headers.get("authorization")) {
    return NextResponse.json(
      { error: "Decisions are made in the product by a signed-in person, not with a bearer token" },
      { status: 403 },
    );
  }

  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  let body: { approve?: unknown; note?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  if (typeof body.approve !== "boolean") {
    return NextResponse.json({ error: "approve must be true or false" }, { status: 422 });
  }
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : undefined;

  try {
    const intent = await decideIntent(db, id, body.approve, note);
    return NextResponse.json({ intent, outcome: describeOutcome(intent) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "id must be a uuid" }, { status: 422 });

  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  try {
    const intent = await cancelIntent(db, id);
    if (!intent) {
      return NextResponse.json(
        { error: "Not cancelled: it is not your proposal, or it is no longer waiting" },
        { status: 409 },
      );
    }
    return NextResponse.json({ intent, outcome: describeOutcome(intent) });
  } catch (err) {
    return fail(err);
  }
}
