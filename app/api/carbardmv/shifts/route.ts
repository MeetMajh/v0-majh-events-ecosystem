import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"

import { CAR_BAR_TENANT_ID, withTenant } from "@/lib/tenant-brands"

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    // Check staff role
    const { data: staffRole } = await supabase
      .from("staff_roles")
      .select("role")
      .eq("user_id", user.id)
      .single()

    if (!staffRole) {
      return NextResponse.json({ error: "Not authorized" }, { status: 403 })
    }

    const body = await request.json()
    
    const shift = {
      staff_id: body.staff_id,
      booking_id: body.booking_id || null,
      shift_date: body.shift_date,
      start_time: body.start_time,
      end_time: body.end_time,
      role: body.role,
      location: body.location || null,
      notes: body.notes || null,
      status: "scheduled",
    }

    const { data, error } = await supabase
      .from("cb_staff_shifts")
      .insert(withTenant(shift, CAR_BAR_TENANT_ID))
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, data })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const { data, error } = await supabase
      .from("cb_staff_shifts")
      .select("*, profiles(first_name, last_name)")
      .order("shift_date", { ascending: true })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ data })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
