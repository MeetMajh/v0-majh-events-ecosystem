"use client"

/*
  Every like, dislike, save, share, view and comment on a media item goes through one database
  function, public.media_engage (migration 149). The counts on player_media are rebuilt from the
  rows each time, so what a page shows is what the database holds. Guests can view and share
  (counted once per device); everything else needs a signed-in player.
*/

import { createClient } from "@/lib/supabase/client"

export type MediaAction =
  | "view" | "like" | "unlike" | "dislike" | "undislike"
  | "save" | "unsave" | "share" | "comment" | "delete_comment"

export type MediaCounts = { views: number; likes: number; dislikes: number; comments: number; saves: number; shares: number }
export type MediaMe = { signed_in: boolean; liked: boolean; disliked: boolean; saved: boolean; owner: boolean }
export type MediaState =
  | { ok: true; counts: MediaCounts; me: MediaMe; comment_id?: string | null }
  | { ok: false; reason: string }

export const MEDIA_REASONS: Record<string, string> = {
  not_found: "This item no longer exists. Its owner may have deleted it.",
  private: "Its owner has made this item private.",
  awaiting_review: "This item is waiting for moderator review. It becomes public once approved.",
  processing: "This video is still being processed. It will appear here in a minute or two.",
  deleted_after_archive: "This video was archived and later deleted after its owner got two notices (MAJH's video retention rules).",
  not_available: "This item isn't available to you right now.",
  sign_in_required: "Sign in to do that.",
  comment_length: "Comments must be 1 to 1,000 characters.",
  slow_down: "You're commenting very fast. Wait a minute and try again.",
  reply_target_missing: "The comment you replied to was removed.",
  not_yours: "You can only remove your own comments (or comments on your own uploads).",
  device_required: "Your browser blocked the view counter.",
  unknown_action: "That action isn't supported.",
}

export function mediaReason(reason: string | undefined | null): string {
  return (reason && MEDIA_REASONS[reason]) || "Something went wrong. Please try again."
}

/** A stable id for this browser, so a guest's view or share counts once. */
export function deviceKey(): string {
  try {
    let k = window.localStorage.getItem("majh_device")
    if (!k) {
      k = `d_${crypto.randomUUID()}`
      window.localStorage.setItem("majh_device", k)
    }
    return k
  } catch {
    return `d_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
  }
}

export async function mediaState(mediaId: string): Promise<MediaState> {
  const { data, error } = await createClient().rpc("media_state", { p_media: mediaId, p_device: deviceKey() })
  if (error) return { ok: false, reason: error.message }
  return data as MediaState
}

export async function engageMedia(
  mediaId: string,
  action: MediaAction,
  opts: { body?: string; parentId?: string; channel?: string } = {},
): Promise<MediaState> {
  // a play keeps the video "recently played" for the storage report and the retention rules (migration 189)
  if (action === "view") void createClient().rpc("media_played", { p_media: mediaId }).then(() => undefined, () => undefined)
  const { data, error } = await createClient().rpc("media_engage", {
    p_media: mediaId,
    p_action: action,
    p_device: deviceKey(),
    p_body: opts.body ?? null,
    p_parent: opts.parentId ?? null,
    p_channel: opts.channel ?? "link",
  })
  if (error) return { ok: false, reason: error.message }
  return data as MediaState
}

export function mediaUrl(mediaId: string): string {
  return `${window.location.origin}/media/${mediaId}`
}

/** Opens the phone's share sheet (or copies the link) and records the share. */
export async function shareMedia(mediaId: string, title?: string): Promise<{ state: MediaState; copied: boolean }> {
  const url = mediaUrl(mediaId)
  let channel = "link"
  let copied = false
  try {
    if (navigator.share) {
      await navigator.share({ title: title || "Watch on MAJH Events", url })
      channel = "native"
    } else {
      await navigator.clipboard.writeText(url)
      copied = true
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError") return { state: { ok: false, reason: "cancelled" }, copied: false }
    try { await navigator.clipboard.writeText(url); copied = true } catch { /* nothing left to try */ }
  }
  return { state: await engageMedia(mediaId, "share", { channel }), copied }
}
