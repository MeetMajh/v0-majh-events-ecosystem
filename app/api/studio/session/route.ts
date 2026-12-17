import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createClient } from "@/lib/supabase/server"
import {
  getMyStreamSession,
  createStreamSession,
  startStreamSession,
  endStreamSession,
} from "@/lib/majh-studio-actions"
import { retryWaitingRecording, startStudioRecording, stopStudioRecording } from "@/lib/streaming/recording"

export async function GET() {
  const result = await getMyStreamSession()
  return NextResponse.json(result)
}

// PUT - Create a new stream session
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json()
    console.log("[v0] Creating stream session:", body)
    const result = await createStreamSession(body)
    console.log("[v0] Create session result:", result)
    return NextResponse.json(result)
  } catch (error) {
    console.error("[v0] PUT Session API error:", error)
    return NextResponse.json({ error: "Failed to create session" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { action, sessionId, ...data } = body
    console.log("[v0] POST /api/studio/session - action:", action, "sessionId:", sessionId)

    switch (action) {
      case "create":
        const createResult = await createStreamSession(data)
        return NextResponse.json(createResult)

      case "start":
        if (!sessionId) {
          return NextResponse.json({ error: "Session ID required" }, { status: 400 })
        }
        const startResult = await startStreamSession(sessionId)
        if ((startResult as { error?: string })?.error) return NextResponse.json(startResult)
        // Record it (LiveKit egress -> Mux) when the switchboard runs recording. Never blocks going live.
        const recording = await startStudioRecording(sessionId, new URL(request.url).origin)
        return NextResponse.json({ ...startResult, recording })

      case "heartbeat": {
        // The broadcaster's studio tab reports in every 30 s while live; a session silent for
        // 3 minutes is ended by the database sweep (migration 134), so a closed tab never stays "live".
        if (!sessionId) {
          return NextResponse.json({ error: "Session ID required" }, { status: 400 })
        }
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        const { data: alive, error } = await createAdminClient().rpc("stream_publisher_heartbeat", {
          p_session: sessionId,
          p_user: user.id,
        })
        if (error) {
          console.error("[studio/session] heartbeat failed", error)
          return NextResponse.json({ error: "Heartbeat failed" }, { status: 500 })
        }
        if (alive === true) await retryWaitingRecording(sessionId, new URL(request.url).origin)
        return NextResponse.json({ live: alive === true })
      }

      case "end":
        if (!sessionId) {
          return NextResponse.json({ error: "Session ID required" }, { status: 400 })
        }
        const endResult = await endStreamSession(sessionId)
        if (!(endResult as { error?: string })?.error) await stopStudioRecording(sessionId)
        return NextResponse.json(endResult)

      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 })
    }
  } catch (error) {
    console.error("Session API error:", error)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
