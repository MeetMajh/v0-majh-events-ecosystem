"use server"

import { createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"

/*
  Tournament tickets (migration 146). Every write goes through the database functions, which decide who may
  act: the reporter (their own ticket, public replies), and the tournament's organizer, TOs and moderators
  (can_moderate_tournament). Staff can add internal notes players never see. Tables are read-only from here.
*/

type Result = { success?: boolean; error?: string }

function reasonText(reason?: string): string {
  switch (reason) {
    case "not_in_tournament":
      return "Only players and staff of this tournament can open a ticket."
    case "title_required":
      return "Give the ticket a short title."
    case "slow_down":
      return "Too many tickets in a few minutes. Please wait."
    case "empty":
      return "Write a message first."
    case "assignee_not_staff":
      return "That person isn't staff for this tournament."
    default:
      return "Something went wrong."
  }
}

// ── Read ──
export async function getTournamentIssues(tournamentId: string, filters?: {
  status?: string
  severity?: string
  category?: string
  escalationLevel?: number
}) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("tournament_issues")
    .select("*")
    .eq("tournament_id", tournamentId)
    .order("last_activity_at", { ascending: false })
  if (error) return []
  return (data ?? []).filter(
    (i) =>
      (!filters?.status || i.status === filters.status) &&
      (!filters?.severity || i.severity === filters.severity) &&
      (!filters?.category || i.category === filters.category) &&
      (!filters?.escalationLevel || i.escalation_level === filters.escalationLevel),
  )
}

/** Every ticket the signed-in person may see (their own, plus tournaments they staff). */
export async function getAllIssues(filters?: { status?: string; escalationLevel?: number }) {
  const supabase = await createClient()
  let query = supabase
    .from("tournament_issues")
    .select("*, tournament:tournaments(id, name, slug)")
    .order("last_activity_at", { ascending: false })
  if (filters?.status) query = query.eq("status", filters.status)
  if (filters?.escalationLevel) query = query.eq("escalation_level", filters.escalationLevel)
  const { data, error } = await query
  return error ? [] : data ?? []
}

export type TicketMessage = { id: number; author_id: string | null; body: string; internal: boolean; created_at: string; author: string }

export async function getIssueThread(issueId: string): Promise<TicketMessage[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from("tournament_issue_messages")
    .select("id, author_id, body, internal, created_at")
    .eq("issue_id", issueId)
    .order("id")
  const rows = data ?? []
  const ids = [...new Set(rows.map((m) => m.author_id).filter(Boolean))] as string[]
  const { data: people } = ids.length
    ? await supabase.from("profiles").select("id, display_name, username").in("id", ids)
    : { data: [] as { id: string; display_name: string | null; username: string | null }[] }
  const name = new Map((people ?? []).map((p) => [p.id, p.display_name?.trim() || p.username || "Player"]))
  return rows.map((m) => ({ ...m, author: m.author_id ? name.get(m.author_id) ?? "Player" : "MAJH" }))
}

// ── Write ──
export async function openTicket(input: {
  tournamentId: string
  category: string
  title: string
  body?: string
  matchId?: string | null
  severity?: string
}): Promise<Result & { issueId?: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("open_tournament_ticket", {
    p_tournament: input.tournamentId,
    p_category: input.category,
    p_title: input.title,
    p_body: input.body ?? "",
    p_match: input.matchId ?? null,
    p_severity: input.severity ?? "medium",
  })
  if (error) return { error: error.message }
  const r = data as { ok: boolean; reason?: string; issue_id?: string }
  if (!r.ok) return { error: reasonText(r.reason) }
  revalidatePath(`/dashboard/tournaments/${input.tournamentId}`)
  return { success: true, issueId: r.issue_id }
}

export async function replyToTicket(issueId: string, body: string, internal = false): Promise<Result> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("ticket_reply", { p_issue: issueId, p_body: body, p_internal: internal })
  if (error) return { error: error.message }
  const r = data as { ok: boolean; reason?: string }
  return r.ok ? { success: true } : { error: reasonText(r.reason) }
}

export async function updateTicket(
  issueId: string,
  changes: { status?: string; assignTo?: string; severity?: string; escalate?: boolean; resolution?: string },
): Promise<Result> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("ticket_update", {
    p_issue: issueId,
    p_status: changes.status ?? null,
    p_assign_to: changes.assignTo ?? null,
    p_severity: changes.severity ?? null,
    p_escalate: changes.escalate ?? false,
    p_resolution: changes.resolution ?? null,
  })
  if (error) return { error: error.message }
  const r = data as { ok: boolean; reason?: string }
  return r.ok ? { success: true } : { error: reasonText(r.reason) }
}

// ── Form-based wrappers kept for the existing screens ──
export async function createIssue(formData: FormData) {
  const tournamentId = formData.get("tournament_id") as string
  const description = (formData.get("description") as string) ?? ""
  const r = await openTicket({
    tournamentId,
    category: (formData.get("category") as string) || "other",
    severity: (formData.get("severity") as string) || "medium",
    title: (formData.get("title") as string) ?? "",
    body: description,
  })
  return r.error ? { error: r.error } : { success: true, issue: { id: r.issueId } }
}

export async function updateIssueStatus(formData: FormData) {
  const r = await updateTicket(formData.get("issue_id") as string, {
    status: formData.get("status") as string,
    resolution: (formData.get("resolution") as string | null) || undefined,
  })
  revalidatePath("/dashboard")
  return r
}

export async function escalateIssue(formData: FormData) {
  const issueId = formData.get("issue_id") as string
  const reason = (formData.get("reason") as string) ?? ""
  const r = await updateTicket(issueId, { escalate: true })
  if (r.error) return r
  if (reason.trim()) await replyToTicket(issueId, `Escalated: ${reason}`, true)
  revalidatePath("/dashboard")
  return { success: true }
}

export async function assignIssue(formData: FormData) {
  const r = await updateTicket(formData.get("issue_id") as string, {
    assignTo: formData.get("assignee_id") as string,
    status: "in_progress",
  })
  revalidatePath("/dashboard")
  return r
}

export async function addIssueComment(formData: FormData) {
  const r = await replyToTicket(
    formData.get("issue_id") as string,
    formData.get("comment") as string,
    formData.get("is_internal") === "true",
  )
  revalidatePath("/dashboard")
  return r
}

export async function getIssueStats(tournamentId?: string) {
  const supabase = await createClient()
  let query = supabase.from("tournament_issues").select("status, severity, escalation_level")
  if (tournamentId) query = query.eq("tournament_id", tournamentId)
  const { data, error } = await query
  if (error || !data) return { open: 0, inProgress: 0, escalated: 0, resolved: 0, critical: 0 }
  return {
    open: data.filter((i) => i.status === "open").length,
    inProgress: data.filter((i) => i.status === "in_progress").length,
    escalated: data.filter((i) => i.status === "escalated").length,
    resolved: data.filter((i) => i.status === "resolved" || i.status === "closed").length,
    critical: data.filter((i) => i.severity === "critical" && i.status !== "resolved" && i.status !== "closed").length,
  }
}
