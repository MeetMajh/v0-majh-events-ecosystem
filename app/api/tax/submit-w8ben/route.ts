import { createClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { requestCountry } from "@/lib/payouts/connect"

/**
 * W-8BEN for players who are not US persons (migration 116, D-021).
 * The database checks the form (tax_forms_w8ben_fields); this route only shapes it.
 * Prizes to a W-8BEN player are held for finance until a CPA-approved foreign-source policy
 * is recorded (core.foreign_prize_policy) - that is the database's rule, not this route's.
 */
const COUNTRY = /^[A-Z]{2}$/

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const legalName = String(body.legalName ?? "").trim()
    const citizenshipCountry = String(body.citizenshipCountry ?? "").trim().toUpperCase()
    const residenceCountry = String(body.residenceCountry ?? "").trim().toUpperCase()
    const addressLine1 = String(body.addressLine1 ?? "").trim()
    const city = String(body.city ?? "").trim()
    const postalCode = String(body.postalCode ?? "").trim()
    const dateOfBirth = String(body.dateOfBirth ?? "").trim()
    const foreignTinLastFour = String(body.foreignTinLastFour ?? "").trim()
    const treatyCountry = String(body.treatyCountry ?? "").trim().toUpperCase()
    const attestedOutsideUs = body.attestedOutsideUs === true
    const certificationAccepted = body.certificationAccepted === true

    if (!legalName || !addressLine1 || !city || !postalCode || !dateOfBirth) {
      return NextResponse.json({ error: "Name, address, city, postal code and date of birth are required" }, { status: 400 })
    }
    if (!COUNTRY.test(citizenshipCountry) || !COUNTRY.test(residenceCountry)) {
      return NextResponse.json({ error: "Countries are two-letter codes, e.g. BB, JM, TT" }, { status: 400 })
    }
    if (residenceCountry === "US") {
      return NextResponse.json({ error: "A US resident submits a W-9, not a W-8BEN" }, { status: 400 })
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      return NextResponse.json({ error: "Date of birth is YYYY-MM-DD" }, { status: 400 })
    }
    if (foreignTinLastFour && !/^[A-Za-z0-9]{4}$/.test(foreignTinLastFour)) {
      return NextResponse.json({ error: "Foreign tax number: the last 4 characters only" }, { status: 400 })
    }
    if (treatyCountry && !COUNTRY.test(treatyCountry)) {
      return NextResponse.json({ error: "Treaty country is a two-letter code" }, { status: 400 })
    }
    if (!certificationAccepted) {
      return NextResponse.json({ error: "Please accept the certification" }, { status: 400 })
    }

    const today = new Date().toISOString().split("T")[0]
    const fields = {
      legal_name: legalName,
      address_line1: addressLine1,
      city,
      postal_code: postalCode,
      country: residenceCountry,
      citizenship_country: citizenshipCountry,
      residence_country: residenceCountry,
      date_of_birth: dateOfBirth,
      foreign_tin_last_four: foreignTinLastFour || null,
      treaty_country: treatyCountry || null,
      attested_outside_us: attestedOutsideUs,
      // Where the request came from when the player attested: logged for the audit trail, never used to block.
      attestation_country: attestedOutsideUs ? requestCountry(request) : null,
      signature_date: today,
      certification_accepted: true,
      status: "submitted",
    }

    // A W-8BEN still waiting for review can be corrected; anything else is a new form.
    const { data: pending } = await supabase
      .from("tax_forms")
      .select("id")
      .eq("user_id", user.id)
      .eq("form_type", "w8ben")
      .eq("status", "submitted")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (pending) {
      const { data: updated, error } = await supabase
        .from("tax_forms")
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq("id", pending.id)
        .select("id")
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      if (!updated || updated.length === 0) {
        return NextResponse.json({ error: "That form can no longer be changed" }, { status: 409 })
      }
    } else {
      const { error } = await supabase.from("tax_forms").insert({
        user_id: user.id,
        form_type: "w8ben",
        tax_year: Number(today.slice(0, 4)),
        ...fields,
      })
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    }

    await supabase.from("profiles").update({ tax_form_status: "submitted" }).eq("id", user.id)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("W-8BEN submission error:", error)
    return NextResponse.json({ error: "Failed to submit the W-8BEN" }, { status: 500 })
  }
}
