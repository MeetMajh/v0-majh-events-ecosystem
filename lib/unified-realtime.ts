"use client"

import { createClient } from "@/lib/supabase/client"
import { useEffect, useState, useCallback } from "react"
import type { RealtimeChannel } from "@supabase/supabase-js"
import type { LiveStream as ApiLiveStream } from "@/lib/streaming/kinds"

// ============================================================================
// UNIFIED REALTIME STATE LAYER
// This connects all pages to the same live data sources
// ============================================================================

export interface LiveStream {
  id: string
  title: string
  status: "live" | "offline" | "ended"
  viewerCount: number
  streamerName: string
  streamerAvatar?: string
  gameId?: string
  gameName?: string
  thumbnailUrl?: string
  type: "studio" | "obs" | "external"
  startedAt?: string
  /** Where to watch it (lib/streaming/kinds.ts watchPath) */
  watchPath?: string
}

export interface LiveEvent {
  id: string
  type: "stream_started" | "stream_ended" | "viewer_joined" | "clip_created" | "match_update"
  data: Record<string, unknown>
  timestamp: string
}

// Global singleton for realtime subscriptions
let globalChannel: RealtimeChannel | null = null
let subscribers: Set<(streams: LiveStream[]) => void> = new Set()
let eventSubscribers: Set<(event: LiveEvent) => void> = new Set()
let currentStreams: LiveStream[] = []

// ============================================================================
// CORE SUBSCRIPTION MANAGER
// ============================================================================

export function initializeRealtimeConnection() {
  if (globalChannel) return // Already initialized

  const supabase = createClient()

  // Subscribe to all live stream changes across tables
  globalChannel = supabase
    .channel("unified-live-state")
    // Stream sessions (MAJH Studio)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "stream_sessions",
        filter: "visibility=eq.public",
      },
      (payload) => {
        handleStreamSessionChange(payload)
      }
    )
    // User streams (Go Live OBS)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "user_streams",
        filter: "is_public=eq.true",
      },
      (payload) => {
        handleUserStreamChange(payload)
      }
    )
    // Stream sources (Admin external)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "stream_sources",
        filter: "is_active=eq.true",
      },
      (payload) => {
        handleStreamSourceChange(payload)
      }
    )
    // Viewer and like counts (migration 134)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "stream_stats" },
      () => {
        void fetchAllLiveStreams()
      }
    )
    // Player media (new clips)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "player_media",
        filter: "visibility=eq.public",
      },
      (payload) => {
        emitEvent({
          id: payload.new.id,
          type: "clip_created",
          data: payload.new,
          timestamp: new Date().toISOString(),
        })
      }
    )
    .subscribe()

  // Initial fetch
  fetchAllLiveStreams()
}

function handleStreamSessionChange(payload: any) {
  const { eventType, new: newRecord, old: oldRecord } = payload

  if (eventType === "INSERT" && newRecord.status === "live") {
    emitEvent({
      id: newRecord.id,
      type: "stream_started",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  } else if (eventType === "UPDATE" && oldRecord?.status === "live" && newRecord.status !== "live") {
    emitEvent({
      id: newRecord.id,
      type: "stream_ended",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  }

  fetchAllLiveStreams()
}

function handleUserStreamChange(payload: any) {
  const { eventType, new: newRecord, old: oldRecord } = payload

  if (eventType === "INSERT" && newRecord.status === "live") {
    emitEvent({
      id: newRecord.id,
      type: "stream_started",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  } else if (eventType === "UPDATE" && oldRecord?.status === "live" && newRecord.status !== "live") {
    emitEvent({
      id: newRecord.id,
      type: "stream_ended",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  }

  fetchAllLiveStreams()
}

function handleStreamSourceChange(payload: any) {
  const { eventType, new: newRecord, old: oldRecord } = payload

  if (eventType === "UPDATE" && !oldRecord?.is_live && newRecord.is_live) {
    emitEvent({
      id: newRecord.id,
      type: "stream_started",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  } else if (eventType === "UPDATE" && oldRecord?.is_live && !newRecord.is_live) {
    emitEvent({
      id: newRecord.id,
      type: "stream_ended",
      data: newRecord,
      timestamp: new Date().toISOString(),
    })
  }

  fetchAllLiveStreams()
}

// One answer for what's live, shared with the live hub: GET /api/live (public.live_now(),
// migration 134). Calls that land while one is running are coalesced into a single reload.
let fetching: Promise<void> | null = null
let fetchAgain = false
async function fetchAllLiveStreams(): Promise<void> {
  if (fetching) {
    fetchAgain = true
    return fetching
  }
  fetching = (async () => {
    try {
      const res = await fetch("/api/live", { cache: "no-store" })
      const body = await res.json()
      const list = (body?.streams ?? []) as ApiLiveStream[]
      currentStreams = list.map((l) => ({
        id: l.id,
        title: l.title || (l.kind === "studio" ? "MAJH Studio Stream" : l.kind === "obs" ? "Live stream" : "Stream"),
        status: "live" as const,
        viewerCount: l.kind === "source" ? l.stats.viewers_now || l.platform_viewers || 0 : l.stats.viewers_now,
        streamerName: l.streamer?.display_name || (l.kind === "source" ? l.platform || "External" : "MAJH Streamer"),
        streamerAvatar: l.streamer?.avatar_url ?? undefined,
        gameId: l.game?.id,
        gameName: l.game?.name,
        thumbnailUrl: l.thumbnail_url ?? undefined,
        type: l.kind === "source" ? ("external" as const) : l.kind,
        startedAt: l.started_at ?? undefined,
        watchPath: l.watch_path,
      }))
      notifySubscribers()
    } catch (err) {
      console.error("[realtime] could not load live streams", err)
    } finally {
      fetching = null
      if (fetchAgain) {
        fetchAgain = false
        void fetchAllLiveStreams()
      }
    }
  })()
  return fetching
}

function notifySubscribers() {
  subscribers.forEach((callback) => callback(currentStreams))
}

function emitEvent(event: LiveEvent) {
  eventSubscribers.forEach((callback) => callback(event))
}

// ============================================================================
// REACT HOOKS
// ============================================================================

/**
 * Hook to get all live streams with real-time updates
 */
export function useLiveStreams(): LiveStream[] {
  const [streams, setStreams] = useState<LiveStream[]>(currentStreams)

  useEffect(() => {
    initializeRealtimeConnection()

    const callback = (newStreams: LiveStream[]) => {
      setStreams([...newStreams])
    }

    subscribers.add(callback)
    return () => {
      subscribers.delete(callback)
    }
  }, [])

  return streams
}

/**
 * Hook to get real-time live events (stream started, ended, etc.)
 */
export function useLiveEvents(onEvent?: (event: LiveEvent) => void): LiveEvent[] {
  const [events, setEvents] = useState<LiveEvent[]>([])

  useEffect(() => {
    initializeRealtimeConnection()

    const callback = (event: LiveEvent) => {
      setEvents((prev) => [event, ...prev].slice(0, 50)) // Keep last 50 events
      onEvent?.(event)
    }

    eventSubscribers.add(callback)
    return () => {
      eventSubscribers.delete(callback)
    }
  }, [onEvent])

  return events
}

/**
 * Hook for live stream count (for nav badges, etc.)
 */
export function useLiveCount(): number {
  const streams = useLiveStreams()
  return streams.filter((s) => s.status === "live").length
}

/**
 * Hook for specific stream by ID with real-time updates
 */
export function useStream(streamId: string): LiveStream | null {
  const streams = useLiveStreams()
  return streams.find((s) => s.id === streamId) || null
}

/**
 * Hook to force refresh all streams
 */
export function useRefreshStreams() {
  return useCallback(() => {
    fetchAllLiveStreams()
  }, [])
}

// ============================================================================
// CLEANUP
// ============================================================================

export function cleanupRealtimeConnection() {
  if (globalChannel) {
    const supabase = createClient()
    supabase.removeChannel(globalChannel)
    globalChannel = null
  }
  subscribers.clear()
  eventSubscribers.clear()
  currentStreams = []
}
