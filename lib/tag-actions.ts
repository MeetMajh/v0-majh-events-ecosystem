"use server"

import { createClient } from "@/lib/supabase/server"

/**
 * Tags for anything registered in public.tag_entity_types (migration 106): clips, streams,
 * tournaments, events — and any feature added later by adding a row there.
 *
 * The database normalises (lowercase, "#" and spaces stripped, at most 10), keeps one shared
 * platform vocabulary, and refuses anyone but the item's owner or staff.
 */
export type TaggableEntity = "player_media" | "stream_session" | "tournament" | "event"

export interface ContentTag {
  slug: string
  label: string
}

export async function setContentTags(
  entityType: TaggableEntity,
  entityId: string,
  tags: string[],
): Promise<{ tags?: ContentTag[]; error?: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("set_content_tags", {
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_tags: tags,
  })
  if (error) return { error: error.message }
  return { tags: ((data as { tags?: ContentTag[] } | null)?.tags ?? []) }
}

export async function getContentTags(entityType: TaggableEntity, entityId: string): Promise<ContentTag[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from("content_tags")
    .select("tags(slug, label)")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
  return (data ?? [])
    .map((row) => {
      const t = (row as { tags: ContentTag | ContentTag[] | null }).tags
      return Array.isArray(t) ? t[0] : t
    })
    .filter((t): t is ContentTag => !!t)
}
