"use server"

/*
  FIXED 2026-11-19 — `.catch()` on a Supabase query builder.

  Verified by running it against @supabase/supabase-js rather than reasoning
  about it:

      typeof builder.then   -> "function"
      typeof builder.catch  -> "undefined"
      builder.catch(fn)     -> TypeError: ....catch is not a function
      await builder         -> RESOLVES, with the failure in `.error`

  Two bugs in one line, therefore.

  First, PostgrestFilterBuilder is a thenable, not a Promise. It implements
  `then` and nothing else, so `.catch(...)` threw a TypeError the moment the
  line executed — taking down the whole surrounding action, which is the
  opposite of the "don't let this failure block the operation" intent the
  comments state.

  Second, and why `.then(undefined, handler)` would NOT have been a fix
  either: supabase-js does not reject. It catches transport and Postgres
  errors internally and resolves with `{ data: null, error: {...} }`. A
  rejection handler would never have fired even if `.catch` had existed. The
  only way to see a failure is to read `error` off the resolved result.
*/

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { createClient, createAdminClient } from "@/lib/supabase/server"
import { requireStaffAction } from "@/lib/auth/require-staff"
import { toStaffRoleValue } from "@/lib/auth/staff-roles"

import { MAJH_EVENTS_TENANT_ID, withTenant } from "@/lib/tenant-brands"
import { activeBusiness } from "@/lib/business"

// ── Menu Items ──

export async function createMenuItem(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  // A menu belongs to a business (migration 110): the one the person is acting for.
  const business = await activeBusiness(supabase)
  if (!business) redirect(`/dashboard/admin/menu?error=${encodeURIComponent("Choose the business this item belongs to")}`)

  const item = {
    tenant_id: business.tenantId,
    category_id: formData.get("category_id") as string,
    name: formData.get("name") as string,
    description: formData.get("description") as string,
    price_cents: Math.round(parseFloat(formData.get("price") as string) * 100),
    sku: (formData.get("sku") as string) || null,
    is_available: formData.get("is_available") === "on",
    is_featured: formData.get("is_featured") === "on",
  }

  const { data, error } = await supabase.from("menu_items").insert(item).select().single()

  if (error) {
    redirect(`/dashboard/admin/menu?error=${encodeURIComponent(error.message)}`)
  }

  const trackInventory = formData.get("track_inventory") === "on"
  const qty = parseInt(formData.get("quantity") as string) || 0
  const threshold = parseInt(formData.get("low_stock_threshold") as string) || 5

  await supabase.from("inventory").insert({
    tenant_id: business.tenantId,
    menu_item_id: data.id,
    quantity_on_hand: qty,
    low_stock_threshold: threshold,
    track_inventory: trackInventory,
  })

  revalidatePath("/dashboard/admin/menu")
  redirect("/dashboard/admin/menu")
}

export async function updateMenuItem(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const id = formData.get("id") as string

  const updates = {
    category_id: formData.get("category_id") as string,
    name: formData.get("name") as string,
    description: formData.get("description") as string,
    price_cents: Math.round(parseFloat(formData.get("price") as string) * 100),
    sku: (formData.get("sku") as string) || null,
    is_available: formData.get("is_available") === "on",
    is_featured: formData.get("is_featured") === "on",
  }

  // .select() so a refused update is seen: RLS returns no rows instead of an error, and the
  // old code redirected as if the new price had been saved.
  const { data: saved, error } = await supabase.from("menu_items").update(updates).eq("id", id).select("id")

  if (error) {
    redirect(`/dashboard/admin/menu?error=${encodeURIComponent(error.message)}`)
  }
  if (!saved || saved.length === 0) {
    redirect(`/dashboard/admin/menu?error=${encodeURIComponent("Not saved: you cannot change this business's menu (needs catalog permission for it).")}`)
  }

  revalidatePath("/dashboard/admin/menu")
  redirect("/dashboard/admin/menu")
}

export async function deleteMenuItem(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const id = formData.get("id") as string

  await supabase.from("menu_items").delete().eq("id", id)

  revalidatePath("/dashboard/admin/menu")
}

// ── Inventory ──

export async function updateInventory(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const menuItemId = formData.get("menu_item_id") as string
  const quantity = parseInt(formData.get("quantity_on_hand") as string)
  const threshold = parseInt(formData.get("low_stock_threshold") as string)
  const priceText = (formData.get("price") as string | null)?.trim()

  const { data: saved, error } = await supabase
    .from("inventory")
    .update({ quantity_on_hand: quantity, low_stock_threshold: threshold, updated_at: new Date().toISOString() })
    .eq("menu_item_id", menuItemId)
    .select("id")
  if (error || !saved || saved.length === 0) {
    redirect(`/dashboard/admin/inventory?error=${encodeURIComponent(error?.message ?? "Not saved: you cannot change this business's stock.")}`)
  }

  // The selling price lives on the menu item; changing it here changes it everywhere it is sold.
  if (priceText) {
    const priceCents = Math.round(parseFloat(priceText) * 100)
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      redirect(`/dashboard/admin/inventory?error=${encodeURIComponent("Price must be a number of dollars, e.g. 4.50")}`)
    }
    const { data: priced, error: priceError } = await supabase
      .from("menu_items").update({ price_cents: priceCents }).eq("id", menuItemId).select("id")
    if (priceError || !priced || priced.length === 0) {
      redirect(`/dashboard/admin/inventory?error=${encodeURIComponent(priceError?.message ?? "Stock saved, but the price was not: you cannot change this business's menu.")}`)
    }
  }

  revalidatePath("/dashboard/admin/inventory")
  revalidatePath("/dashboard/admin/menu")
  revalidatePath("/dashboard/pos")
  redirect("/dashboard/admin/inventory?success=Saved")
}

// ── Orders ──

export async function updateOrderStatus(formData: FormData) {
  const { supabase } = await requireStaffAction("staff")
  const orderId = formData.get("order_id") as string
  const status = formData.get("status") as string

  const { error } = await supabase.from("orders").update({ status }).eq("id", orderId)

  if (error) {
    return
  }

  if (status === "completed") {
    const { data: order } = await supabase
      .from("orders")
      .select("*, customer_id, total_cents, payment_method, payment_status")
      .eq("id", orderId)
      .single()

    if (order && order.payment_status !== "paid" && order.payment_method === "cash") {
      await supabase.from("orders").update({ payment_status: "paid" }).eq("id", orderId)
    }

    if (order?.customer_id && order.total_cents > 0) {
      const pointsToAward = Math.floor(order.total_cents / 100)

      if (pointsToAward > 0) {
        // The SERVICE acting: staff marking a cash order paid earns the
        // CUSTOMER points. Guarded by requireStaffAction("staff"). The points
        // ledger is the record; the database keeps points_balance in step
        // (migration 091). Previously this inserted as the staff member,
        // which RLS refused silently, then called an increment_points RPC
        // that does not exist.
        const { error: pointsError } = await createAdminClient().from("points_transactions").insert({
          tenant_id: MAJH_EVENTS_TENANT_ID,
          user_id: order.customer_id,
          order_id: orderId,
          amount: pointsToAward,
          type: "purchase_earn",
          description: `Earned from order ${order.order_number}`,
        })
        if (pointsError) {
          console.error("[orders] points earn was not recorded:", pointsError.message)
        }
      }
    }
  }

  revalidatePath("/dashboard/admin/orders")
  revalidatePath("/dashboard/pos")
}

// ── Staff Roles ──

export async function assignStaffRole(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("manager")
  const email = formData.get("email") as string
  const role = formData.get("role") as string

  const { data: users } = await createAdminClient().auth.admin.listUsers()
  const targetUser = users?.users?.find((u) => u.email === email)

  if (!targetUser) {
    const { error: inviteError } = await supabase
      .from("invitations")
      .insert({
        email: email.toLowerCase(),
        invitation_type: "staff",
        role,
        invited_by: userId,
      })

    if (inviteError) {
      redirect(`/dashboard/admin/staff?error=${encodeURIComponent(inviteError.message)}`)
    }

    revalidatePath("/dashboard/admin/staff")
    redirect(`/dashboard/admin/staff?success=${encodeURIComponent(`Invitation sent to ${email}`)}`)
  }

  const { error } = await supabase
    .from("staff_roles")
    .upsert({ user_id: targetUser.id, role }, { onConflict: "user_id" })

  if (error) {
    redirect(`/dashboard/admin/staff?error=${encodeURIComponent(error.message)}`)
  }

  revalidatePath("/dashboard/admin/staff")
  redirect("/dashboard/admin/staff")
}

export async function cancelInvitation(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const invitationId = formData.get("invitation_id") as string

  await supabase
    .from("invitations")
    .update({ status: "cancelled" })
    .eq("id", invitationId)

  revalidatePath("/dashboard/admin/staff")
}

export async function resendInvitation(formData: FormData) {
  const { supabase } = await requireStaffAction("manager")
  const invitationId = formData.get("invitation_id") as string

  await supabase
    .from("invitations")
    .update({
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      status: "pending",
    })
    .eq("id", invitationId)

  revalidatePath("/dashboard/admin/staff")
  redirect(`/dashboard/admin/staff?success=${encodeURIComponent("Invitation resent")}`)
}

export async function getPendingInvitations(type?: string) {
  const { supabase } = await requireStaffAction("manager")

  let query = supabase
    .from("invitations")
    .select("*, inviter:profiles!invited_by(first_name, last_name)")
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })

  if (type) {
    query = query.eq("invitation_type", type)
  }

  const { data } = await query
  return data ?? []
}

// ── User Management ──

export async function getAllUsers() {
  const { supabase } = await requireStaffAction("manager")

  // The Supabase Admin Auth API requires the SERVICE ROLE key. Called on a
  // user-scoped client it returns nothing and fails silently - which is why
  // User Management showed "Total Users 0" while profiles loaded fine: the
  // whole result is mapped over authUsers.users, so an empty list empties
  // the page. Guarded above.
  const { data: authUsers } = await createAdminClient().auth.admin.listUsers()
  // The ADMIN acting, guarded by requireStaffAction("manager").
  const { data: profiles } = await createAdminClient()
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: false })

  const { data: staffRoles } = await supabase
    .from("staff_roles")
    .select("user_id, role")

  const staffMap = new Map(staffRoles?.map(sr => [sr.user_id, sr.role]) ?? [])

  return authUsers?.users?.map(user => ({
    id: user.id,
    email: user.email,
    email_confirmed_at: user.email_confirmed_at,
    created_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at,
    profile: profiles?.find(p => p.id === user.id),
    staff_role: staffMap.get(user.id),
  })) ?? []
}

export async function createUserManually(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("manager")

  const email = formData.get("email") as string
  const firstName = formData.get("first_name") as string
  const lastName = formData.get("last_name") as string
  const role = formData.get("role") as string | null
  const sendInvite = formData.get("send_invite") === "on"

  const { data: authUsers } = await createAdminClient().auth.admin.listUsers()
  const existingUser = authUsers?.users?.find(u => u.email === email.toLowerCase())

  if (existingUser) {
    redirect(`/dashboard/admin/users?error=${encodeURIComponent("User with this email already exists")}`)
  }

  if (sendInvite) {
    const { error: inviteError } = await supabase
      .from("invitations")
      .insert({
        email: email.toLowerCase(),
        invitation_type: role ? "staff" : "general",
        role: role || null,
        invited_by: userId,
      })

    if (inviteError) {
      redirect(`/dashboard/admin/users?error=${encodeURIComponent(inviteError.message)}`)
    }

    revalidatePath("/dashboard/admin/users")
    redirect(`/dashboard/admin/users?success=${encodeURIComponent(`Invitation sent to ${email}`)}`)
  } else {
    const { data: newUser, error: createError } = await createAdminClient().auth.admin.createUser({
      email: email.toLowerCase(),
      email_confirm: true,
      user_metadata: { first_name: firstName, last_name: lastName },
    })

    if (createError || !newUser.user) {
      redirect(`/dashboard/admin/users?error=${encodeURIComponent(createError?.message || "Failed to create user")}`)
    }

    await supabase.from("profiles").upsert({
      id: newUser.user.id,
      first_name: firstName,
      last_name: lastName,
    })

    if (role) {
      // Normalised for the same reason as acceptInvitation: the
      // staff_roles_role_check constraint accepts only the uppercase
      // taxonomy, and an unmappable value should fail loudly rather than be
      // silently refused by the database.
      const staffRole = toStaffRoleValue(role)
      if (staffRole) {
        const { error: staffError } = await supabase.from("staff_roles").upsert({
          user_id: newUser.user.id,
          role: staffRole,
        }, { onConflict: "user_id" })
        if (staffError) {
          console.error("[createUser] staff_roles upsert failed:", staffError.message)
        }
      } else {
        console.error(`[createUser] role "${role}" maps to no permitted staff_roles value; not granted.`)
      }
    }

    revalidatePath("/dashboard/admin/users")
    redirect(`/dashboard/admin/users?success=${encodeURIComponent(`User ${email} created successfully`)}`)
  }
}

export async function deleteUser(formData: FormData) {
  const { supabase } = await requireStaffAction("owner")
  const userId = formData.get("user_id") as string

  const { error } = await createAdminClient().auth.admin.deleteUser(userId)

  if (error) {
    redirect(`/dashboard/admin/users?error=${encodeURIComponent(error.message)}`)
  }

  revalidatePath("/dashboard/admin/users")
}

// ── Accept Invitation (for new user signup) ──

export async function acceptInvitation(token: string, userId: string) {
  const supabase = await createClient()

  const { data: invitation, error } = await supabase
    .from("invitations")
    .select("*")
    .eq("token", token)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .single()

  if (error || !invitation) {
    return { error: "Invalid or expired invitation" }
  }

  await supabase
    .from("invitations")
    .update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
      accepted_by: userId,
    })
    .eq("id", invitation.id)

  if (invitation.invitation_type === "staff" && invitation.role) {
    /*
      FIXED 2026-11-19 (D-011 item 1). This used to copy invitation.role
      STRAIGHT into staff_roles with no mapping and no error check.

      public.invitations holds lowercase values — 4 pending rows with
      role='manager' and 2 with 'organizer'. Writing 'manager' into
      staff_roles would have armed 84 permissive policies for that user,
      because those policies test for the lowercase strings and nothing in
      the table held them. It was blocked only by accident: the query above
      filters on expires_at and all six expired in June. A NEW staff
      invitation with role='manager' would not have been blocked.

      Now normalised to the permitted uppercase taxonomy, and the write is
      checked — previously a refused upsert left the invitation marked
      accepted with no role granted, silently.
    */
    const staffRole = toStaffRoleValue(invitation.role)
    if (!staffRole) {
      console.error(
        `[acceptInvitation] invitation ${invitation.id} carries role ` +
        `"${invitation.role}", which maps to no permitted staff_roles value. ` +
        `Invitation accepted; role NOT granted.`
      )
      return {
        success: true,
        invitation,
        warning: `Role "${invitation.role}" could not be granted — it is not a recognised staff role.`,
      }
    }

    const { error: staffError } = await supabase.from("staff_roles").upsert({
      user_id: userId,
      role: staffRole,
    }, { onConflict: "user_id" })

    if (staffError) {
      console.error("[acceptInvitation] staff_roles upsert failed:", staffError.message)
      return { error: `Invitation accepted but the role could not be granted: ${staffError.message}` }
    }
  } else if (invitation.invitation_type === "tournament_participant" && invitation.tournament_id) {
    await supabase.from("tournament_registrations").insert({
      tournament_id: invitation.tournament_id,
      user_id: userId,
      status: "registered",
    })
  }

  return { success: true, invitation }
}

export async function getInvitationByToken(token: string) {
  const supabase = await createClient()

  const { data } = await supabase
    .from("invitations")
    .select("*, tournaments(name, slug)")
    .eq("token", token)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .single()

  return data
}

export async function removeStaffRole(formData: FormData) {
  const { supabase } = await requireStaffAction("owner")
  const userId = formData.get("user_id") as string

  await supabase.from("staff_roles").delete().eq("user_id", userId)

  revalidatePath("/dashboard/admin/staff")
}

// ── Organizer Requests ──

export async function getOrganizerRequests(status?: string) {
  const { supabase } = await requireStaffAction("manager")

  let query = supabase
    .from("organizer_requests")
    .select(`
      *,
      user:profiles!user_id(id, first_name, last_name, avatar_url),
      reviewer:profiles!reviewed_by(first_name, last_name)
    `)
    .order("created_at", { ascending: false })

  if (status) {
    query = query.eq("status", status)
  }

  const { data, error } = await query
  if (error) console.error("Error fetching organizer requests:", error)
  return data ?? []
}

export async function approveOrganizerRequest(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("manager")
  const requestId = formData.get("request_id") as string
  const notes = formData.get("notes") as string | null

  const { data: request, error: fetchError } = await supabase
    .from("organizer_requests")
    .select("user_id")
    .eq("id", requestId)
    .single()

  if (fetchError || !request) {
    redirect(`/dashboard/admin/organizers?error=${encodeURIComponent("Request not found")}`)
  }

  const { error: updateError } = await supabase
    .from("organizer_requests")
    .update({
      status: "approved",
      reviewed_by: userId,
      reviewed_at: new Date().toISOString(),
      review_notes: notes,
    })
    .eq("id", requestId)

  if (updateError) {
    redirect(`/dashboard/admin/organizers?error=${encodeURIComponent(updateError.message)}`)
  }

  /*
    Was role: "organizer" — a lowercase literal that 31 policies test for and
    that staff_roles_role_check no longer permits. TENANT_ORGANIZER was added
    to the taxonomy in migration 20261119_011 so this grant has a permitted
    value to write.
  */
  const { error: organizerError } = await supabase.from("staff_roles").upsert({
    user_id: request.user_id,
    role: "TENANT_ORGANIZER",
  }, { onConflict: "user_id" })

  if (organizerError) {
    redirect(`/dashboard/admin/organizers?error=${encodeURIComponent(organizerError.message)}`)
  }

  revalidatePath("/dashboard/admin/organizers")
  redirect(`/dashboard/admin/organizers?success=${encodeURIComponent("Request approved - user is now an organizer")}`)
}

export async function rejectOrganizerRequest(formData: FormData) {
  const { supabase, userId } = await requireStaffAction("manager")
  const requestId = formData.get("request_id") as string
  const notes = formData.get("notes") as string | null

  const { error } = await supabase
    .from("organizer_requests")
    .update({
      status: "rejected",
      reviewed_by: userId,
      reviewed_at: new Date().toISOString(),
      review_notes: notes,
    })
    .eq("id", requestId)

  if (error) {
    redirect(`/dashboard/admin/organizers?error=${encodeURIComponent(error.message)}`)
  }

  revalidatePath("/dashboard/admin/organizers")
  redirect(`/dashboard/admin/organizers?success=${encodeURIComponent("Request rejected")}`)
}

export async function submitOrganizerRequest(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  const reason = formData.get("reason") as string
  const experience = formData.get("experience") as string
  const gamesOfInterest = formData.getAll("games") as string[]

  const { data: existing } = await supabase
    .from("organizer_requests")
    .select("id, status")
    .eq("user_id", user.id)
    .eq("status", "pending")
    .single()

  if (existing) {
    return { error: "You already have a pending organizer request" }
  }

  const { error } = await supabase.from("organizer_requests").insert({
    user_id: user.id,
    reason,
    experience,
    games_of_interest: gamesOfInterest,
  })

  if (error) {
    return { error: error.message }
  }

  revalidatePath("/dashboard")
  return { success: true }
}

// ── POS: Create order (staff-facing) ──

export async function createPosOrder(formData: FormData) {
  const { supabase } = await requireStaffAction("staff")
  const business = await activeBusiness(supabase)
  if (!business) return { error: "Choose the business this till belongs to" }

  // Only ids, quantities and notes come from the till. Prices, the order, its lines and the
  // stock change are taken from the menu and recorded together by public.pos_place_order
  // (migration 110), so a tampered price or a half-saved order is not possible.
  const raw: Array<{ id: string; quantity: number; notes?: string }> = JSON.parse((formData.get("items") as string) || "[]")
  const { data, error } = await supabase.rpc("pos_place_order", {
    p_tenant: business.tenantId,
    p_items: raw.map((i) => ({ menu_item_id: i.id, quantity: i.quantity, notes: i.notes ?? null })),
    p_payment_method: (formData.get("payment_method") as string) || "cash",
    p_customer_email: (formData.get("customer_email") as string) || null,
    p_notes: (formData.get("notes") as string) || null,
  })
  if (error) return { error: error.message }

  revalidatePath("/dashboard/pos")
  revalidatePath("/dashboard/admin/orders")
  revalidatePath("/dashboard/admin/inventory")
  revalidatePath("/dashboard/kds")
  return { order: data as { order_id: string; order_number: string; total_cents: number } }
}
