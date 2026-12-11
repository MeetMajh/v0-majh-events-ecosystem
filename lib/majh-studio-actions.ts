"use server"

import { createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"
import { nanoid } from "nanoid"

// ═══════════════════════════════════════════════════════════════════════════════
// MAJH STUDIO - In-Browser Streaming System
// WebRTC-based streaming using LiveKit
// ═══════════════════════════════════════════════════════════════════════════════

export interface StreamSession {
  id: string
  user_id: string
  title: string
  description?: string
  game_id?: string
  category?: string
  livekit_room_name: string
  status: "offline" | "live" | "ended"
  visibility: "public" | "private" | "unlisted"
  peak_viewers: number
  total_views: number
  total_chat_messages: number
  started_at?: string
  ended_at?: string
  created_at: string
  updated_at?: string
  thumbnail_url?: string
  vod_url?: string
  stream_key?: string
  multistream_enabled: boolean
  chat_enabled: boolean
  clips_enabled: boolean
  // Also on public.stream_sessions (newer columns used by the watch page).
  host_id?: string | null
  viewer_count?: number | null
  allow_chat?: boolean | null
  allow_clips?: boolean | null
  room_name?: string | null
  mux_stream_id?: string | null
  mux_playback_id?: string | null
  // Recording (migration 136): LiveKit egress -> Mux; the replay's playback ID once Mux has it.
  mux_vod_playback_id?: string | null
  recording_status?: "starting" | "recording" | "processing" | "ready" | "failed" | "off" | null
  recording_note?: string | null
  mux_asset_id?: string | null
  rtmp_url?: string | null
  host?: {
    id: string
    display_name: string
    avatar_url?: string
  }
  game?: {
    id: string
    name: string
    logo_url?: string
  }
  // Computed properties for compatibility
  is_live?: boolean
  is_public?: boolean
}

export interface StreamLayout {
  id: string
  stream_id: string
  layout_type: "fullscreen" | "picture_in_picture" | "side_by_side"
  camera_enabled: boolean
  camera_position: "top_left" | "top_right" | "bottom_left" | "bottom_right"
  camera_size: "small" | "medium" | "large"
  overlay_enabled: boolean
  overlay_config: Record<string, any>
}

export interface CreateSessionInput {
  title: string
  description?: string
  game_id?: string
  is_public?: boolean
  allow_chat?: boolean
  allow_clips?: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// LiveKit Token Generation
// ─────────────────────────────────────────────────────────────────────────────

interface TokenOptions {
  roomName: string
  participantName: string
  participantIdentity: string
  canPublish?: boolean
  canSubscribe?: boolean
}

/**
 * Generate a LiveKit access token
 * In production, use livekit-server-sdk. For now, we'll use a simple JWT.
 */
export async function generateLiveKitToken(options: TokenOptions) {
  const apiKey = process.env.LIVEKIT_API_KEY
  const apiSecret = process.env.LIVEKIT_API_SECRET
  
  if (!apiKey || !apiSecret) {
    // In production, fail properly - don't return mock tokens
    const isProduction = process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production"
    if (isProduction) {
      throw new Error("LiveKit credentials not configured. Please set LIVEKIT_API_KEY and LIVEKIT_API_SECRET environment variables.")
    }
    // Development fallback only
    console.warn("[DEV] LiveKit credentials not configured - streaming features limited")
    throw new Error("LiveKit credentials not configured (LIVEKIT_API_KEY / LIVEKIT_API_SECRET)")
  }

  // Use livekit-server-sdk in production
  const { AccessToken } = await import("livekit-server-sdk")
  
  const at = new AccessToken(apiKey, apiSecret, {
    identity: options.participantIdentity,
    name: options.participantName,
  })
  
  at.addGrant({
    roomJoin: true,
    room: options.roomName,
    canPublish: options.canPublish ?? false,
    canSubscribe: options.canSubscribe ?? true,
  })

  // The LiveKit project's address (wss://<project>.livekit.cloud). No fallback: a wrong or missing
  // address must fail loudly (see /api/studio/livekit-check), not point at a server that isn't there.
  const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL?.trim()
  if (!wsUrl || !/^wss?:\/\//.test(wsUrl)) {
    throw new Error("NEXT_PUBLIC_LIVEKIT_URL is missing or does not start with wss://")
  }
  return { token: await at.toJwt(), wsUrl }
}

// ─────────────────────────────────────────────────────────────────────────────
// Stream Session Management
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a new stream session
 */
export async function createStreamSession(input: CreateSessionInput) {
  console.log("[v0] createStreamSession called with:", JSON.stringify(input))
  
  const supabase = await createClient()
  
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  console.log("[v0] Auth check - user:", user?.id, "error:", authError?.message)
  
  if (!user) {
    console.log("[v0] No user found - returning error")
    return { error: "You must be logged in to stream" }
  }

  // Check for existing active session
  const { data: existing } = await supabase
    .from("stream_sessions")
    .select("id")
    .eq("user_id", user.id)
    .eq("status", "live")
    .single()

  if (existing) {
    return { error: "You already have an active stream. End it first." }
  }

  // Generate unique room name and stream key
  const livekit_room_name = `majh-${nanoid(12)}`
  const stream_key = `sk_${nanoid(24)}`
  
  console.log("[v0] Inserting stream session for user:", user.id)

  const { data, error } = await supabase
    .from("stream_sessions")
    .insert({
      user_id: user.id,
      title: input.title,
      description: input.description,
      game_id: input.game_id,
      livekit_room_name,
      stream_key,
      status: "offline",
      visibility: input.is_public !== false ? "public" : "private",
      chat_enabled: input.allow_chat ?? true,
      clips_enabled: input.allow_clips ?? true,
    })
    .select()
    .single()

  if (error) {
    console.error("[v0] Error creating stream session:", error)
    return { error: error.message }
  }

  console.log("[v0] Stream session created:", data?.id)

  // Create default layout for user (matches actual schema: user_id, name, layout_data)
  const { error: layoutError } = await supabase.from("stream_layouts").upsert({
    user_id: user.id,
    name: "Default Layout",
    layout_data: {
      layout_type: "picture_in_picture",
      camera_enabled: true,
      camera_position: "bottom_right",
      camera_size: "small",
      overlay_enabled: true,
    },
    is_default: true,
  }, { onConflict: 'user_id,name' })
  
  if (layoutError) {
    console.log("[v0] Layout upsert failed (non-critical):", layoutError.message)
  }

  revalidatePath("/dashboard/studio")
  return { session: data as StreamSession }
}

/**
 * Start a stream (go live)
 */
export async function startStreamSession(sessionId: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: "Unauthorized" }
  }

  // A session must have a video room before it can go live. Older rows (and rows made outside the
  // studio) may not, so give them one now instead of going "live" with nothing to watch.
  const { data: current } = await supabase
    .from("stream_sessions")
    .select("livekit_room_name, ended_at")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle()
  if (!current) {
    return { error: "Stream not found" }
  }
  if (current.ended_at) {
    return { error: "This stream has ended. Start a new one." }
  }

  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from("stream_sessions")
    .update({
      status: "live",
      is_live: true,
      started_at: now,
      updated_at: now,
      ...(current.livekit_room_name ? {} : { livekit_room_name: `majh-${nanoid(12)}` }),
    })
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .select()
    .single()

  if (error) {
    console.error("Error starting stream:", error)
    return { error: error.message }
  }

  revalidatePath("/dashboard/studio")
  revalidatePath("/live")
  return { data: data as StreamSession }
}

/**
 * End a stream and optionally save as VOD
 */
export async function endStreamSession(sessionId: string, vodUrl?: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: "Unauthorized" }
  }

  // Get session details before ending
  const { data: session } = await supabase
    .from("stream_sessions")
    .select("*")
    .eq("id", sessionId)
    .single()

  if (!session) {
    return { error: "Session not found" }
  }

  const endedAt = new Date().toISOString()
  
  // Calculate stream duration
  const startedAt = session.started_at ? new Date(session.started_at) : new Date()
  const durationSeconds = Math.floor((new Date(endedAt).getTime() - startedAt.getTime()) / 1000)

  // Update session as ended
  const { data, error } = await supabase
    .from("stream_sessions")
    .update({
      status: "ended",
      is_live: false,
      ended_at: endedAt,
      updated_at: endedAt,
      vod_url: vodUrl || null,
    })
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .select()
    .single()

  if (error) {
    console.error("Error ending stream:", error)
    return { error: error.message }
  }

  // If we have a VOD URL, save it to player_media for the feed
  if (vodUrl || session.vod_url) {
    const { data: vodRecord, error: vodError } = await supabase
      .from("player_media")
      .insert({
        player_id: user.id,
        title: session.title || "Stream Recording",
        description: session.description || `Stream recording from ${new Date(startedAt).toLocaleDateString()}`,
        media_type: "vod",
        source_type: "stream",
        video_url: vodUrl || session.vod_url,
        url: vodUrl || session.vod_url,
        stream_id: sessionId,
        duration_seconds: durationSeconds,
        visibility: session.visibility,
        moderation_status: "approved",
        is_live: false,
        game_id: session.game_id,
        view_count: session.total_views || 0,
      })
      .select()
      .single()

    if (vodError) {
      console.log("[v0] VOD save error (non-critical):", vodError.message)
    } else {
      // Update session with VOD media ID
      await supabase
        .from("stream_sessions")
        .update({ vod_media_id: vodRecord?.id })
        .eq("id", sessionId)
    }
  }

  revalidatePath("/dashboard/studio")
  revalidatePath("/live")
  revalidatePath("/clips")
  return { data: data as StreamSession }
}

/**
 * Get current user's active stream session
 */
export async function getMyStreamSession() {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { data: null }
  }

  const { data, error } = await supabase
    .from("stream_sessions")
    .select("*")
    .eq("user_id", user.id)
    .is("ended_at", null)
    .in("status", ["offline", "live"])
    .not("livekit_room_name", "is", null)
    // An unfinished session is picked up only if it is live or was prepared in the last day;
    // anything older is a leftover and the studio starts fresh instead of reusing it.
    .or(`status.eq.live,created_at.gt.${new Date(Date.now() - 24 * 3600 * 1000).toISOString()}`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error && error.code !== "PGRST116") {
    console.error("Error fetching stream session:", error)
    return { error: error.message }
  }

  return { data: data as StreamSession | null }
}

/**
 * Get stream session by ID
 */
export async function getStreamSession(sessionId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("stream_sessions")
    .select(`
      *,
      host:profiles!stream_sessions_user_id_fkey(id, display_name, avatar_url),
      game:games(id, name, icon_url)
    `)
    .eq("id", sessionId)
    .single()

  if (error) {
    console.error("Error fetching stream session:", error)
    return { error: error.message }
  }

  return { data: data as StreamSession }
}

/**
 * Get all live stream sessions
 */
export async function getLiveStreamSessions(options?: { game_id?: string; limit?: number }) {
  const supabase = await createClient()

  let query = supabase
    .from("stream_sessions")
    .select(`
      *,
      host:profiles!stream_sessions_user_id_fkey(id, display_name, avatar_url),
      game:games(id, name, icon_url)
    `)
    .eq("status", "live")
    .eq("visibility", "public")
    .order("peak_viewers", { ascending: false })

  if (options?.game_id) {
    query = query.eq("game_id", options.game_id)
  }

  if (options?.limit) {
    query = query.limit(options.limit)
  }

  const { data, error } = await query

  if (error) {
    console.error("Error fetching live streams:", error)
    return { error: error.message }
  }

  return { data: data as StreamSession[] }
}

/**
 * Update viewer count
 */
export async function updateViewerCount(sessionId: string, delta: number) {
  const supabase = await createClient()

  // Get current count
  const { data: session } = await supabase
    .from("stream_sessions")
    .select("viewer_count, peak_viewers")
    .eq("id", sessionId)
    .single()

  if (!session) return

  const newCount = Math.max(0, (session.viewer_count || 0) + delta)
  const newPeak = Math.max(session.peak_viewers || 0, newCount)

  await supabase
    .from("stream_sessions")
    .update({
      viewer_count: newCount,
      peak_viewers: newPeak,
    })
    .eq("id", sessionId)
}

// ─────────────────────────────────────────────────────────────────────────────
// Layout Management
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Get stream layout
 */
export async function getStreamLayout(streamId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("stream_layouts")
    .select("*")
    .eq("stream_id", streamId)
    .single()

  if (error && error.code !== "PGRST116") {
    console.error("Error fetching layout:", error)
    return { error: error.message }
  }

  return { data: data as StreamLayout | null }
}

/**
 * Update stream layout
 */
export async function updateStreamLayout(streamId: string, updates: Partial<StreamLayout>) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: "Unauthorized" }
  }

  // Verify ownership
  const { data: session } = await supabase
    .from("stream_sessions")
    .select("user_id")
    .eq("id", streamId)
    .single()

  if (session?.user_id !== user.id) {
    return { error: "Not your stream" }
  }

  const { data, error } = await supabase
    .from("stream_layouts")
    .update({
      ...updates,
      updated_at: new Date().toISOString(),
    })
    .eq("stream_id", streamId)
    .select()
    .single()

  if (error) {
    console.error("Error updating layout:", error)
    return { error: error.message }
  }

  return { data: data as StreamLayout }
}

// ─────────────────────────────────────────────────────────────────────────────
// Chat
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Send chat message
 */
export async function sendChatMessage(streamId: string, message: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: "Must be logged in to chat" }
  }

  // Check if chat is allowed
  const { data: session } = await supabase
    .from("stream_sessions")
    .select("chat_enabled")
    .eq("id", streamId)
    .single()

  if (!session?.chat_enabled) {
    return { error: "Chat is disabled for this stream" }
  }

  const { data, error } = await supabase
    .from("stream_chat_messages")
    .insert({
      stream_id: streamId,
      user_id: user.id,
      message: message.slice(0, 500), // Limit message length
    })
    .select(`
      *,
      user:profiles(id, first_name, last_name, avatar_url)
    `)
    .single()

  if (error) {
    console.error("Error sending message:", error)
    return { error: error.message }
  }

  return { data }
}

/**
 * Get recent chat messages
 */
export async function getChatMessages(streamId: string, limit = 50) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("stream_chat_messages")
    .select(`
      *,
      user:profiles(id, first_name, last_name, avatar_url)
    `)
    .eq("stream_id", streamId)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(limit)

  if (error) {
    console.error("Error fetching messages:", error)
    return { error: error.message }
  }

  return { data: data?.reverse() || [] }
}

// ─────────────────────────────────────────────────────────────────────────────
// Clipping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a clip from the current stream
 * In production, this would trigger a backend worker to extract the clip
 */
export async function createClip(streamId: string, title: string, durationSeconds = 30) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: "Must be logged in to create clips" }
  }

  // Check if clipping is allowed
  const { data: session } = await supabase
    .from("stream_sessions")
    .select("clips_enabled, started_at")
    .eq("id", streamId)
    .single()

  if (!session?.clips_enabled) {
    return { error: "Clipping is disabled for this stream" }
  }

  // Calculate timestamp within stream
  const startedAt = new Date(session.started_at || Date.now())
  const now = new Date()
  const streamTimestamp = Math.floor((now.getTime() - startedAt.getTime()) / 1000)

  // Create clip record (in production, this would queue a job to extract the video)
  const { data, error } = await supabase
    .from("stream_clips")
    .insert({
      stream_id: streamId,
      creator_id: user.id,
      title,
      clip_url: "", // Would be filled by worker
      duration_seconds: durationSeconds,
      stream_timestamp_start: Math.max(0, streamTimestamp - durationSeconds),
      stream_timestamp_end: streamTimestamp,
    })
    .select()
    .single()

  if (error) {
    console.error("Error creating clip:", error)
    return { error: error.message }
  }

  return { data, message: "Clip is being processed. It will appear in your clips shortly." }
}

// ──────────────────────��──────────────────────────────────────────────────────
// Viewer Tracking
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Join stream as viewer
 */
export async function joinStream(streamId: string, sessionId: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()

  const { error } = await supabase
    .from("stream_viewers")
    .upsert({
      stream_id: streamId,
      user_id: user?.id || null,
      session_id: sessionId,
      joined_at: new Date().toISOString(),
      left_at: null,
    }, {
      onConflict: "stream_id,session_id",
    })

  if (!error) {
    await updateViewerCount(streamId, 1)
  }

  return { success: !error }
}

/**
 * Leave stream as viewer
 */
export async function leaveStream(streamId: string, sessionId: string) {
  const supabase = await createClient()

  const { error } = await supabase
    .from("stream_viewers")
    .update({ left_at: new Date().toISOString() })
    .eq("stream_id", streamId)
    .eq("session_id", sessionId)

  if (!error) {
    await updateViewerCount(streamId, -1)
  }

  return { success: !error }
}
