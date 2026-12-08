"use server"

import { createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"
import { requireStaffAction } from "@/lib/auth/require-staff"

import { MAJH_EVENTS_TENANT_ID } from "@/lib/tenant-brands"

// ── News Articles ──

export async function getNewsCategories() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("news_categories")
    .select("*")
    .order("name")
  return data ?? []
}

export async function getArticles(filters?: { category?: string; limit?: number; featured?: boolean }) {
  const supabase = await createClient()
  let query = supabase
    .from("news_articles")
    .select("*, profiles!news_articles_author_id_fkey(first_name, last_name, avatar_url), news_categories(name, slug, color)")
    .eq("is_published", true)
    .order("published_at", { ascending: false })

  if (filters?.category) query = query.eq("category", filters.category)
  if (filters?.featured) query = query.eq("featured", true)
  if (filters?.limit) query = query.limit(filters.limit)

  const { data } = await query
  return data ?? []
}

export async function getArticleBySlug(slug: string) {
  const supabase = await createClient()
  const { data } = await supabase
    .from("news_articles")
    .select("*, profiles!news_articles_author_id_fkey(first_name, last_name, avatar_url), news_categories(name, slug, color)")
    .eq("slug", slug)
    .single()

  if (data) {
    await supabase
      .from("news_articles")
      .update({ view_count: (data.view_count || 0) + 1 })
      .eq("id", data.id)
  }

  return data
}

export async function getAllArticlesAdmin() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("news_articles")
    .select("*, profiles!news_articles_author_id_fkey(first_name, last_name), news_categories(name, slug, color)")
    .order("created_at", { ascending: false })
  return data ?? []
}

export async function createArticle(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("staff")
  const title = formData.get("title") as string
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")
  const isPublished = formData.get("is_published") === "on"
  const isFeatured = formData.get("featured") === "on"
  const categoryId = formData.get("category_id") as string

  const { error } = await supabase.from("news_articles").insert({
    tenant_id: MAJH_EVENTS_TENANT_ID,
    title,
    slug,
    excerpt: formData.get("excerpt") as string,
    content: formData.get("content") as string,
    cover_image_url: formData.get("cover_image_url") as string || null,
    category: formData.get("category") as string || "news",
    category_id: categoryId || null,
    author_id: userId,
    is_published: isPublished,
    featured: isFeatured,
    published_at: isPublished ? new Date().toISOString() : null,
  })

  if (error) return { error: error.message }
  revalidatePath("/news")
  revalidatePath("/dashboard/admin/news")
  return { success: true }
}

export async function updateArticle(formData: FormData) {
  const { supabase } = await requireStaffAction("staff")
  const id = formData.get("id") as string
  const isPublished = formData.get("is_published") === "on"
  const isFeatured = formData.get("featured") === "on"

  const { data: current } = await supabase
    .from("news_articles")
    .select("is_published, published_at")
    .eq("id", id)
    .single()

  const { error } = await supabase.from("news_articles").update({
    title: formData.get("title") as string,
    excerpt: formData.get("excerpt") as string,
    content: formData.get("content") as string,
    cover_image_url: formData.get("cover_image_url") as string || null,
    category: formData.get("category") as string,
    category_id: formData.get("category_id") as string || null,
    is_published: isPublished,
    featured: isFeatured,
    published_at: isPublished
      ? (current?.is_published ? current.published_at : new Date().toISOString())
      : null,
    updated_at: new Date().toISOString(),
  }).eq("id", id)

  if (error) return { error: error.message }
  revalidatePath("/news")
  revalidatePath("/dashboard/admin/news")
  return { success: true }
}

export async function toggleArticleFeatured(id: string, featured: boolean) {
  const { supabase } = await requireStaffAction("manager")
  const { error } = await supabase
    .from("news_articles")
    .update({ featured })
    .eq("id", id)

  if (error) return { error: error.message }
  revalidatePath("/news")
  revalidatePath("/dashboard/admin/news")
  return { success: true }
}

export async function deleteArticle(id: string): Promise<{ success?: boolean; error?: string }> {
  const { supabase } = await requireStaffAction("manager")
  // The error was ignored, so the form said "Article deleted" even when the delete was refused.
  const { error } = await supabase.from("news_articles").delete().eq("id", id)
  if (error) return { error: error.message }
  revalidatePath("/news")
  revalidatePath("/dashboard/admin/news")
  return { success: true }
}

// ── Livestreams ──

export async function getLivestreams() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("livestreams")
    .select("*, tournaments(name, slug)")
    .order("is_live", { ascending: false })
    .order("scheduled_at", { ascending: true })
  return data ?? []
}

export async function createLivestream(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const url = formData.get("embed_url") as string
  let platform: string = "other"
  if (url.includes("twitch")) platform = "twitch"
  else if (url.includes("youtube") || url.includes("youtu.be")) platform = "youtube"
  else if (url.includes("kick")) platform = "kick"

  const { error } = await supabase.from("livestreams").insert({
    title: formData.get("title") as string,
    platform,
    embed_url: url,
    channel_name: formData.get("channel_name") as string || null,
    tournament_id: formData.get("tournament_id") as string || null,
    is_live: formData.get("is_live") === "on",
    scheduled_at: formData.get("scheduled_at") as string || null,
  })

  if (error) return { error: error.message }
  revalidatePath("/live")
  return { success: true }
}

export async function toggleLiveStatus(id: string, isLive: boolean) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("livestreams").update({ is_live: isLive }).eq("id", id)
  revalidatePath("/live")
  return { success: true }
}

export async function deleteLivestream(id: string) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("livestreams").delete().eq("id", id)
  revalidatePath("/live")
  return { success: true }
}

// ── Event Calendar ──

export async function getCalendarEvents(startDate?: string, endDate?: string) {
  const supabase = await createClient()
  let query = supabase
    .from("event_calendar")
    .select("*, tournaments(name, slug)")
    .order("start_date")

  if (startDate) query = query.gte("start_date", startDate)
  if (endDate) query = query.lte("start_date", endDate)

  const { data } = await query
  return data ?? []
}

export async function createCalendarEvent(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const { error } = await supabase.from("event_calendar").insert({
    title: formData.get("title") as string,
    description: formData.get("description") as string,
    type: formData.get("type") as string,
    tournament_id: formData.get("tournament_id") as string || null,
    start_date: formData.get("start_date") as string,
    end_date: formData.get("end_date") as string || null,
    location: formData.get("location") as string || null,
    is_all_day: formData.get("is_all_day") === "on",
    color: formData.get("color") as string || "#c4a24e",
  })

  if (error) return { error: error.message }
  revalidatePath("/calendar")
  return { success: true }
}

export async function deleteCalendarEvent(id: string) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("event_calendar").delete().eq("id", id)
  revalidatePath("/calendar")
  return { success: true }
}

// ── Sponsors ──

export async function getSponsors() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("sponsors")
    .select("*")
    .eq("is_active", true)
    .order("tier")
  return data ?? []
}

export async function createSponsor(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const name = formData.get("name") as string
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")

  const { error } = await supabase.from("sponsors").insert({
    name, slug,
    logo_url: formData.get("logo_url") as string || null,
    website_url: formData.get("website_url") as string || null,
    description: formData.get("description") as string || null,
    contact_email: formData.get("contact_email") as string || null,
    tier: formData.get("tier") as string,
  })

  if (error) return { error: error.message }
  revalidatePath("/esports/sponsors")
  return { success: true }
}

export async function linkSponsorToTournament(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const { error } = await supabase.from("tournament_sponsors").insert({
    tournament_id: formData.get("tournament_id") as string,
    sponsor_id: formData.get("sponsor_id") as string,
    custom_logo_url: formData.get("custom_logo_url") as string || null,
    custom_primary_color: formData.get("custom_primary_color") as string || null,
    custom_secondary_color: formData.get("custom_secondary_color") as string || null,
    ad_banner_url: formData.get("ad_banner_url") as string || null,
    ad_link_url: formData.get("ad_link_url") as string || null,
    placement: formData.get("placement") as string || "sidebar",
  })

  if (error) return { error: error.message }
  revalidatePath("/esports")
  return { success: true }
}

// ── Contact ──

const CONTACT_TYPES = [
  "general", "sponsor_inquiry", "tournament_inquiry", "partnership", "recruitment", "other",
] as const
const CONTACT_STATUSES = ["new", "read", "responded", "spam"] as const

/*
  The public contact form. All 43 submissions it received from March to
  November 2026 were bot spam (migration 085 marked them), because nothing
  stopped a bot. Now:
    - a honeypot field the form hides from people: filled means a bot, and the
      bot is told it succeeded so it has no reason to adapt;
    - the tenant is named, as every write does since b7334eb;
    - the type is checked against the table's own vocabulary.
  RLS lets this insert create only a 'new' row (085).
*/
export async function submitContactForm(formData: FormData) {
  const honeypot = String(formData.get("website") ?? "").trim()
  if (honeypot) return { success: true }

  const name = String(formData.get("name") ?? "").trim()
  const email = String(formData.get("email") ?? "").trim()
  const message = String(formData.get("message") ?? "").trim()
  if (!name || !email || !message) return { error: "Name, email and message are required." }

  const rawType = String(formData.get("type") ?? "general")
  const type = (CONTACT_TYPES as readonly string[]).includes(rawType) ? rawType : "general"

  const supabase = await createClient()
  const { error } = await supabase.from("contact_submissions").insert({
    tenant_id: MAJH_EVENTS_TENANT_ID,
    name,
    email,
    phone: String(formData.get("phone") ?? "").trim() || null,
    subject: String(formData.get("subject") ?? "").trim() || null,
    type,
    message,
  })

  if (error) return { error: "We could not send your message. Please try again." }
  return { success: true }
}

/*
  The inbox. Readable by whoever holds manage_tenant in MAJH Events (owner,
  admin): RLS decides, not this function. Spam is hidden unless asked for.
*/
export async function getContactSubmissions(options: { includeSpam?: boolean } = {}) {
  const supabase = await createClient()
  let query = supabase
    .from("contact_submissions")
    .select("*")
    .eq("tenant_id", MAJH_EVENTS_TENANT_ID)
    .order("created_at", { ascending: false })
  if (!options.includeSpam) query = query.neq("status", "spam")
  const { data } = await query
  return data ?? []
}

export async function updateContactStatus(id: string, status: string) {
  if (!(CONTACT_STATUSES as readonly string[]).includes(status)) {
    return { error: `status must be one of ${CONTACT_STATUSES.join(", ")}` }
  }
  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return { error: "Sign in required" }

  // The old guard here, requireStaffAction("manager"), checked a legacy role
  // the read policy could never match. The database now decides (085:
  // manage_tenant on the enquiry's tenant), and a refused update reaches no
  // row rather than throwing, so the row count is the answer.
  const { data, error } = await supabase
    .from("contact_submissions")
    .update({ status })
    .eq("id", id)
    .select("id")
  if (error) return { error: error.message }
  if (!data?.length) return { error: "Not updated: the enquiry does not exist or you cannot manage it" }
  revalidatePath("/dashboard/admin/contacts")
  return { success: true }
}

// ── Recruitment ──

export async function submitRecruitmentApplication(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { error } = await supabase.from("recruitment_applications").insert({
    user_id: user?.id || null,
    name: formData.get("name") as string,
    email: formData.get("email") as string,
    type: formData.get("type") as string,
    game_interests: formData.get("game_interests") as string || null,
    experience: formData.get("experience") as string || null,
    availability: formData.get("availability") as string || null,
    message: formData.get("message") as string || null,
  })

  if (error) return { error: error.message }
  return { success: true }
}

export async function getRecruitmentApplications() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("recruitment_applications")
    .select("*")
    .order("created_at", { ascending: false })
  return data ?? []
}

export async function updateApplicationStatus(id: string, status: string) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("recruitment_applications").update({ status }).eq("id", id)
  revalidatePath("/dashboard/admin/recruitment")
  return { success: true }
}

// ── Forum ──

export async function getForumThreads(category?: string) {
  const supabase = await createClient()
  let query = supabase
    .from("forum_threads")
    .select("*, profiles!forum_threads_author_id_fkey(id, first_name, last_name, avatar_url)")
    .order("is_pinned", { ascending: false })
    .order("last_reply_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })

  if (category && category !== "all") query = query.eq("category", category)

  const { data } = await query
  return data ?? []
}

export async function getThread(threadId: string) {
  const supabase = await createClient()
  const [
    { data: thread },
    { data: replies },
  ] = await Promise.all([
    supabase
      .from("forum_threads")
      .select("*, profiles!forum_threads_author_id_fkey(id, first_name, last_name, avatar_url)")
      .eq("id", threadId)
      .single(),
    supabase
      .from("forum_replies")
      .select("*, profiles!forum_replies_author_id_fkey(id, first_name, last_name, avatar_url)")
      .eq("thread_id", threadId)
      .order("created_at"),
  ])

  if (!thread) return null
  return { ...thread, replies: replies ?? [] }
}

export async function createThread(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "You must be signed in" }

  const { data, error } = await supabase.from("forum_threads").insert({
    title: formData.get("title") as string,
    category: formData.get("category") as string,
    author_id: user.id,
  }).select().single()

  if (error) return { error: error.message }

  const body = formData.get("body") as string
  if (body) {
    await supabase.from("forum_replies").insert({
      thread_id: data.id,
      author_id: user.id,
      content: body,
    })
  }

  revalidatePath("/community")
  return { success: true, threadId: data.id }
}

export async function createReply(threadId: string, content: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "You must be signed in" }

  const { data: thread } = await supabase.from("forum_threads").select("is_locked").eq("id", threadId).single()
  if (thread?.is_locked) return { error: "This thread is locked" }

  const { error } = await supabase.from("forum_replies").insert({
    thread_id: threadId,
    author_id: user.id,
    content,
  })

  if (error) return { error: error.message }
  revalidatePath(`/community/${threadId}`)
  return { success: true }
}

export async function togglePinThread(threadId: string, isPinned: boolean) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("forum_threads").update({ is_pinned: isPinned }).eq("id", threadId)
  revalidatePath("/community")
  return { success: true }
}

export async function toggleLockThread(threadId: string, isLocked: boolean) {
  const { supabase } = await requireStaffAction("manager")
  await supabase.from("forum_threads").update({ is_locked: isLocked }).eq("id", threadId)
  revalidatePath("/community")
  return { success: true }
}
