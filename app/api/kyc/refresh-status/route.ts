import { createClient, createAdminClient } from "@/lib/supabase/server"
import { NextResponse } from "next/server"
import { getStripe } from "@/lib/stripe"

export async function POST() {
  try {
    const stripe = getStripe()
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Latest KYC session: the session table, else the id kept on the profile (sessions started
    // before the session row could be stored only have that).
    const { data: sessionRow } = await supabase
      .from("kyc_sessions")
      .select("stripe_session_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data: me } = await supabase.from("my_profile").select("stripe_identity_session_id").eq("id", user.id).maybeSingle()
    const kycSession = { stripe_session_id: sessionRow?.stripe_session_id ?? me?.stripe_identity_session_id ?? null }

    if (!kycSession?.stripe_session_id) {
      return NextResponse.json({ error: "No KYC session found" }, { status: 404 })
    }

    // Fetch status from Stripe
    const session = await stripe.identity.verificationSessions.retrieve(
      kycSession.stripe_session_id
    )

    // Map Stripe status to our status
    let kycStatus: string
    switch (session.status) {
      case "verified":
        kycStatus = "verified"
        break
      case "requires_input":
        kycStatus = "requires_input"
        break
      case "processing":
        kycStatus = "pending"
        break
      case "canceled":
        kycStatus = "rejected"
        break
      default:
        kycStatus = "pending"
    }

    // Update KYC session (server write: the table is read-only to the person)
    await createAdminClient()
      .from("kyc_sessions")
      .update({
        status: session.status,
        completed_at: session.status === "verified" ? new Date().toISOString() : null,
      })
      .eq("stripe_session_id", kycSession.stripe_session_id)

    // Update profile
    await createAdminClient()
      .from("profiles")
      .update({
        kyc_status: kycStatus,
        kyc_verified: kycStatus === "verified",
        kyc_submitted_at: kycStatus === "verified" ? new Date().toISOString() : null,
      })
      .eq("id", user.id)

    return NextResponse.json({
      status: kycStatus,
      stripeStatus: session.status,
    })
  } catch (error) {
    console.error("KYC status refresh error:", error)
    return NextResponse.json(
      { error: "Failed to refresh status" },
      { status: 500 }
    )
  }
}
