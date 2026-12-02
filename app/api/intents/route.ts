import { NextResponse } from "next/server";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  IntentError,
  describeOutcome,
  intentCatalogue,
  intentQueue,
  proposeIntent,
  type Channel,
} from "@/lib/reflexive/intents";

export const dynamic = "force-dynamic";

/*
  The headless door. One endpoint every client can use: the web app (cookie
  session), and anything that is not a browser — the companion app, a
  Discord bot, a Twitch extension backend, a kiosk — by sending the user's
  Supabase access token as a Bearer token.

  This route holds NO service-role key and makes no authorization decision
  of its own. It forwards the caller's identity to the database, where RLS
  and the intent guards decide. Whatever a caller can do here, they could
  already do by hand; nothing more.

    GET  /api/intents                 -> the intent catalogue (self-describing)
    GET  /api/intents?tenant=<uuid>   -> proposals waiting for a decision
    POST /api/intents                 -> propose  (Idempotency-Key header required)
*/

const CLIENT_CHANNELS: Channel[] = ["web", "companion", "discord", "twitch", "api", "kiosk"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function dbFor(req: Request): Promise<SupabaseClient> {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    return createSupabaseClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: auth } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
  }
  return createClient();
}

async function requireUser(db: SupabaseClient) {
  const { data, error } = await db.auth.getUser();
  return error || !data.user ? null : data.user;
}

function fail(err: unknown) {
  if (err instanceof IntentError) {
    const status =
      err.kind === "forbidden" ? 403 : err.kind === "conflict" ? 409 : err.kind === "invalid" ? 422 : 400;
    return NextResponse.json({ error: err.message, kind: err.kind }, { status });
  }
  console.error("[api/intents]", err);
  return NextResponse.json({ error: "Internal error" }, { status: 500 });
}

export async function GET(req: Request) {
  const db = await dbFor(req);
  if (!(await requireUser(db))) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const tenant = new URL(req.url).searchParams.get("tenant");
  try {
    if (tenant) {
      if (!UUID_RE.test(tenant)) {
        return NextResponse.json({ error: "tenant must be a uuid" }, { status: 422 });
      }
      return NextResponse.json({ queue: await intentQueue(db, tenant) });
    }
    return NextResponse.json({ catalogue: await intentCatalogue(db) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  const db = await dbFor(req);
  if (!(await requireUser(db))) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }

  const idempotencyKey = req.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return NextResponse.json(
      { error: "Idempotency-Key header is required: a retry must not do the thing twice" },
      { status: 428 },
    );
  }

  let body: { tenant_id?: unknown; type?: unknown; payload?: unknown; channel?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }

  const { tenant_id, type, payload } = body;
  const channel = (body.channel ?? "api") as Channel;
  if (typeof tenant_id !== "string" || !UUID_RE.test(tenant_id)) {
    return NextResponse.json({ error: "tenant_id must be a uuid" }, { status: 422 });
  }
  if (typeof type !== "string") {
    return NextResponse.json({ error: "type is required, e.g. booking.open" }, { status: 422 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "payload must be a JSON object" }, { status: 422 });
  }
  // Clients may name their door, but cannot claim to be Ralph: agent
  // proposals come only from the server-side agent runtime.
  if (!CLIENT_CHANNELS.includes(channel)) {
    return NextResponse.json(
      { error: `channel must be one of ${CLIENT_CHANNELS.join(", ")}` },
      { status: 422 },
    );
  }

  try {
    const intent = await proposeIntent(db, {
      tenantId: tenant_id,
      type,
      payload: payload as Record<string, unknown>,
      idempotencyKey,
      channel,
    });
    const status =
      intent.status === "committed" ? 201 : intent.status === "proposed" ? 202 : 422;
    return NextResponse.json({ intent, outcome: describeOutcome(intent) }, { status });
  } catch (err) {
    return fail(err);
  }
}
