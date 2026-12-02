"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { requireStaffAction } from "@/lib/auth/require-staff"

import { MAJH_EVENTS_TENANT_ID, withTenant } from "@/lib/tenant-brands"

/*
  AN OPEN QUESTION, recorded rather than decided.

  This file is reached ONLY from components/carbardmv — new-segment-form,
  new-campaign-form, new-template-form. It is, by every route into it, a Car
  Bar surface. And crm_segment_members.client_id is a foreign key to
  cb_clients: a segment groups CAR BAR clients.

  But all three of its tables default to MAJH Events, and all seven rows that
  exist today sit there — 2 segments, 1 campaign, 4 templates — while the
  single cb_clients row they are about sits in Car Bar.

  So either:
    (a) this is Car Bar's marketing estate and the default is wrong, and
        those seven rows are mis-filed; or
    (b) it is a MAJH Events tool that happens to be surfaced inside the
        CarBarDMV dashboard, and the default is right.

  Code cannot answer that; it is a question about whose marketing lists those
  are. So this keeps MAJH_EVENTS_TENANT_ID — which is what the database
  default produces and where every existing row already is — and changes
  nothing. Flipping it is one constant here plus an UPDATE of seven rows.

  What it does fix either way: before this, a user who belongs ONLY to Car
  Bar got Car Bar from core.default_tenant_for_insert's single-tenant branch,
  while everyone else got MAJH Events. Two people using the same form were
  splitting this table between two tenants. It is consistent now, whichever
  answer turns out to be right.
*/
// ════════════════════════════════════════════
// SEGMENTS
// ════════════════════════════════════════════

export async function createSegment(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("staff")

  const criteria: Record<string, any> = {}

  const minLtv = formData.get("min_ltv") as string
  if (minLtv && parseInt(minLtv) > 0) {
    criteria.min_lifetime_value = parseInt(minLtv) * 100
  }

  const statusFilter = formData.get("status_filter") as string
  if (statusFilter && statusFilter !== "any") {
    criteria.status = [statusFilter]
  }

  const cityFilter = formData.get("city_filter") as string
  if (cityFilter) {
    criteria.city = cityFilter
  }

  const sourceFilter = formData.get("source_filter") as string
  if (sourceFilter && sourceFilter !== "any") {
    criteria.source = sourceFilter
  }

  const hasBirthday = formData.get("has_birthday") === "on"
  if (hasBirthday) {
    criteria.has_birthday = true
  }

  const { data: segment, error } = await supabase
    .from("crm_segments")
    .insert({
      tenant_id: MAJH_EVENTS_TENANT_ID,
      name: formData.get("name") as string,
      description: (formData.get("description") as string) || null,
      criteria,
      is_dynamic: formData.get("is_dynamic") === "on",
      created_by: userId,
    })
    .select()
    .single()

  if (error) return { error: error.message }

  if (segment && formData.get("is_dynamic") === "on") {
    await refreshSegmentMembers(segment.id, criteria)
  }

  revalidatePath("/dashboard/carbardmv/segments")
  return { success: true, segmentId: segment?.id }
}

export async function refreshSegmentMembers(segmentId: string, criteria: Record<string, any>) {
  const supabase = await createClient()

  let query = supabase.from("cb_clients").select("id")

  if (criteria.min_lifetime_value) {
    query = query.gte("total_revenue_cents", criteria.min_lifetime_value)
  }

  if (criteria.status && Array.isArray(criteria.status)) {
    query = query.in("status", criteria.status)
  }

  if (criteria.city) {
    query = query.ilike("city", `%${criteria.city}%`)
  }

  if (criteria.source) {
    query = query.eq("source", criteria.source)
  }

  if (criteria.has_birthday) {
    query = query.not("birthday", "is", null)
  }

  const { data: clients } = await query

  await supabase.from("crm_segment_members").delete().eq("segment_id", segmentId)

  if (clients && clients.length > 0) {
    await supabase.from("crm_segment_members").insert(withTenant(
      clients.map((c: { id: string }) => ({
        segment_id: segmentId,
        client_id: c.id,
      })), MAJH_EVENTS_TENANT_ID))

    await supabase
      .from("crm_segments")
      .update({ member_count: clients.length, updated_at: new Date().toISOString() })
      .eq("id", segmentId)
  }

  return { success: true, memberCount: clients?.length || 0 }
}

export async function deleteSegment(segmentId: string) {
  const { supabase } = await requireStaffAction("staff")

  const { error } = await supabase.from("crm_segments").delete().eq("id", segmentId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/segments")
  return { success: true }
}

// ════════════════════════════════════════════
// MARKETING CAMPAIGNS
// ════════════════════════════════════════════

export async function createCampaign(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("staff")

  const { data: campaign, error } = await supabase
    .from("marketing_campaigns")
    .insert({
      tenant_id: MAJH_EVENTS_TENANT_ID,
      name: formData.get("name") as string,
      type: (formData.get("type") as string) || "email",
      template_id: (formData.get("template_id") as string) || null,
      segment_id: (formData.get("segment_id") as string) || null,
      subject: (formData.get("subject") as string) || null,
      body: (formData.get("body") as string) || null,
      status: "draft",
      created_by: userId,
    })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing")
  return { success: true, campaignId: campaign?.id }
}

export async function updateCampaignStatus(campaignId: string, status: string) {
  const { supabase } = await requireStaffAction("staff")

  const updates: Record<string, any> = { status, updated_at: new Date().toISOString() }
  if (status === "sent") updates.sent_at = new Date().toISOString()

  const { error } = await supabase.from("marketing_campaigns").update(updates).eq("id", campaignId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing")
  return { success: true }
}

export async function scheduleCampaign(campaignId: string, scheduledAt: string) {
  const { supabase } = await requireStaffAction("staff")

  const { error } = await supabase
    .from("marketing_campaigns")
    .update({
      status: "scheduled",
      scheduled_at: scheduledAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", campaignId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing")
  return { success: true }
}

// ════════════════════════════════════════════
// MARKETING TEMPLATES
// ════════════════════════════════════════════

export async function createTemplate(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("staff")

  const body = formData.get("body") as string
  const variableMatches = body.match(/\{\{(\w+)\}\}/g) || []
  const variables = [...new Set(variableMatches.map((v) => v.replace(/\{\{|\}\}/g, "")))]

  const { error } = await supabase.from("marketing_templates").insert({
    tenant_id: MAJH_EVENTS_TENANT_ID,
    name: formData.get("name") as string,
    type: (formData.get("type") as string) || "email",
    subject: (formData.get("subject") as string) || null,
    body,
    variables,
    is_active: true,
    created_by: userId,
  })

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing/templates")
  return { success: true }
}

export async function updateTemplate(templateId: string, formData: FormData) {
  const { supabase } = await requireStaffAction("staff")

  const body = formData.get("body") as string
  const variableMatches = body.match(/\{\{(\w+)\}\}/g) || []
  const variables = [...new Set(variableMatches.map((v) => v.replace(/\{\{|\}\}/g, "")))]

  const { error } = await supabase
    .from("marketing_templates")
    .update({
      name: formData.get("name") as string,
      type: (formData.get("type") as string) || "email",
      subject: (formData.get("subject") as string) || null,
      body,
      variables,
      updated_at: new Date().toISOString(),
    })
    .eq("id", templateId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing/templates")
  return { success: true }
}

// ════════════════════════════════════════════
// AUTOMATION RULES
// ════════════════════════════════════════════

export async function toggleAutomation(ruleId: string, isActive: boolean) {
  const { supabase } = await requireStaffAction("staff")

  const { error } = await supabase
    .from("automation_rules")
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq("id", ruleId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing/automations")
  return { success: true }
}

export async function updateAutomationRule(ruleId: string, formData: FormData) {
  const { supabase } = await requireStaffAction("staff")

  const triggerConfig: Record<string, any> = {}
  const daysBefore = formData.get("days_before") as string
  const daysAfter = formData.get("days_after") as string
  const delayHours = formData.get("delay_hours") as string

  if (daysBefore) triggerConfig.days_before = parseInt(daysBefore)
  if (daysAfter) triggerConfig.days_after = parseInt(daysAfter)
  if (delayHours) triggerConfig.delay_hours = parseInt(delayHours)

  const { error } = await supabase
    .from("automation_rules")
    .update({
      name: formData.get("name") as string,
      template_id: (formData.get("template_id") as string) || null,
      trigger_config: triggerConfig,
      updated_at: new Date().toISOString(),
    })
    .eq("id", ruleId)

  if (error) return { error: error.message }

  revalidatePath("/dashboard/carbardmv/marketing/automations")
  return { success: true }
}
