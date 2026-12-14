import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

/**
 * GET /api/live-pulse
 * Returns REAL data only - live matches, upcoming tournaments, and recent activity
 * No fake/simulated data allowed
 */
export async function GET() {
  const supabase = await createClient()

  try {
    // Fetch live feature matches (actually streaming now)
    // Live feature tables: tournament matches marked as the feature match whose broadcast is live
    // (feature_matches/matches were never filled; their profile links don't exist).
    const { data: featured } = await supabase
      .from("tournament_matches")
      .select(`
        id, stream_url, viewer_count, timer_started_at,
        round:tournament_rounds(round_number),
        tournament:tournaments(id, name, game_id, games(id, name, icon_url)),
        player1:profiles!tournament_matches_player1_id_fkey(id, display_name, avatar_url),
        player2:profiles!tournament_matches_player2_id_fkey(id, display_name, avatar_url)
      `)
      .eq("is_feature_match", true)
      .in("status", ["pending", "in_progress"])
      .limit(5)
    const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
    const liveMatches = (featured ?? []).map((m: any) => {
      const t = one(m.tournament) as any
      return {
        id: m.id,
        stream_url: m.stream_url,
        viewer_count: m.viewer_count ?? 0,
        started_at: m.timer_started_at,
        match: { id: m.id, round: one(m.round)?.round_number ? `Round ${one(m.round)?.round_number}` : null, status: "live", tournament: t, player1: one(m.player1), player2: one(m.player2) },
        game: t ? one(t.games) : null,
      }
    })

    // Fetch upcoming tournaments (starting within 24 hours)
    const now = new Date()
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000)
    
    const { data: upcomingTournaments } = await supabase
      .from("tournaments")
      .select(`
        id,
        name,
        start_date,
        status,
        game:games(id, name, logo_url)
      `)
      .gte("start_date", now.toISOString())
      .lte("start_date", tomorrow.toISOString())
      .in("status", ["upcoming", "open", "registration_open"])
      .order("start_date", { ascending: true })
      .limit(3)

    // Fetch external stream sources (if any are currently active)
    const { data: externalStreams } = await supabase
      .from("stream_sources")
      .select(`
        id,
        title,
        platform,
        channel_url,
        is_live,
        viewer_count,
        thumbnail_url,
        game:games(id, name, logo_url)
      `)
      .eq("is_live", true)
      .eq("is_active", true)
      .order("viewer_count", { ascending: false })
      .limit(3)

    // Fetch user stream sessions (MAJH Studio streams)
    const { data: userStreams, error: userStreamsError } = await supabase
      .from("stream_sessions")
      .select(`
        id,
        title,
        description,
        status,
        viewer_count,
        started_at,
        user_id,
        game_id
      `)
      .eq("status", "live")
      .order("viewer_count", { ascending: false })
      .limit(5)
    
    if (userStreamsError) {
      console.log("[v0] userStreams error:", userStreamsError)
    }
    console.log("[v0] userStreams found:", userStreams?.length || 0)

    // Fetch recent real activity (last hour)
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)
    
    const { data: recentActivity } = await supabase
      .from("analytics_events")
      .select("id, event_type, event_name, properties, server_timestamp")
      .in("event_type", ["tournament_registration", "match_started", "clip_created"])
      .gte("server_timestamp", oneHourAgo.toISOString())
      .order("server_timestamp", { ascending: false })
      .limit(10)

    // Transform live matches into events
    const liveEvents = (liveMatches || []).map((fm: any) => ({
      id: fm.id,
      type: "match" as const,
      title: fm.match?.tournament?.name 
        ? `${fm.match.round || "Match"} - ${fm.match.tournament.name}`
        : fm.match?.round || "Live Match",
      game: fm.game?.name || fm.match?.tournament?.game_id || "Unknown Game",
      game_id: fm.game?.id,
      viewers: fm.viewer_count || 0,
      isLive: true,
      stream_url: fm.stream_url,
      players: [
        fm.match?.player1 && { 
          name: fm.match.player1.display_name, 
          avatar: fm.match.player1.avatar_url 
        },
        fm.match?.player2 && { 
          name: fm.match.player2.display_name, 
          avatar: fm.match.player2.avatar_url 
        },
      ].filter(Boolean),
    }))

    // Add external streams to live events
    const externalLiveEvents = (externalStreams || []).map((stream: any) => ({
      id: stream.id,
      type: "stream" as const,
      title: stream.title,
      game: stream.game?.name || "Gaming",
      game_id: stream.game?.id,
      viewers: stream.viewer_count || 0,
      isLive: true,
      stream_url: stream.channel_url,
      thumbnail: stream.thumbnail_url,
    }))

    // Add user MAJH Studio streams to live events
    const userStreamEvents = (userStreams || []).map((stream: any) => {
      return {
        id: stream.id,
        type: "user_stream" as const,
        title: stream.title || "MAJH Studio Stream",
        game: "Gaming",
        game_id: stream.game_id,
        viewers: stream.viewer_count || 0,
        isLive: true,
        stream_url: `/live?stream=${stream.id}`,
        streamer: {
          name: "MAJH Streamer",
        },
      }
    })

    // Transform upcoming tournaments
    const upcomingEvents = (upcomingTournaments || []).map((t: any) => {
      const startDate = new Date(t.start_date)
      const diffMs = startDate.getTime() - now.getTime()
      const diffMins = Math.floor(diffMs / (1000 * 60))
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
      
      let startsIn = ""
      if (diffMins < 60) {
        startsIn = `${diffMins} min`
      } else if (diffHours < 24) {
        startsIn = `${diffHours} hr`
      }

      return {
        id: t.id,
        type: "tournament" as const,
        title: t.name,
        game: t.game?.name || "Unknown Game",
        game_id: t.game?.id,
        viewers: 0,
        isLive: false,
        startsIn,
      }
    })

    // Transform activity into feed items
    const activityFeed = (recentActivity || []).map((event: any) => {
      let message = ""
      let type: "clip_trending" | "match_started" | "player_joined" | "tournament_starting" = "player_joined"
      let link = "/"

      switch (event.event_type) {
        case "tournament_registration":
          type = "player_joined"
          message = `New player registered for ${event.properties?.tournament_name || "a tournament"}`
          link = `/esports/tournaments/${event.properties?.tournament_id || ""}`
          break
        case "match_started":
          type = "match_started"
          message = `Match started: ${event.properties?.match_name || "New match"}`
          link = `/live?match=${event.properties?.match_id || ""}`
          break
        case "clip_created":
          type = "clip_trending"
          message = `New clip: "${event.properties?.title || "Untitled"}"`
          link = `/clips/${event.properties?.clip_id || ""}`
          break
      }

      return {
        id: event.id,
        type,
        message,
        timestamp: event.server_timestamp,
        link,
      }
    }).filter((a: any) => a.message) // Only include items with valid messages

    // Calculate totals from REAL data only
    const allLiveEvents = [...liveEvents, ...externalLiveEvents, ...userStreamEvents]
    const totalViewers = allLiveEvents.reduce((sum, e) => sum + (e.viewers || 0), 0)
    const liveCount = allLiveEvents.length

    return NextResponse.json({
      liveEvents: allLiveEvents,
      upcomingEvents,
      activityFeed,
      totalViewers,
      liveCount,
    })
  } catch (error) {
    console.error("Live pulse API error:", error)
    // Return empty data on error - don't fake it
    return NextResponse.json({
      liveEvents: [],
      upcomingEvents: [],
      activityFeed: [],
      totalViewers: 0,
      liveCount: 0,
    })
  }
}
