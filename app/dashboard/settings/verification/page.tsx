import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { KycVerificationCard } from "@/components/settings/kyc-verification-card"
import { TaxFormCard } from "@/components/settings/tax-form-card"
import { W8benFormCard } from "@/components/settings/w8ben-form-card"
import { VerificationBenefits } from "@/components/settings/verification-benefits"

export const metadata = { 
  title: "Identity Verification | Settings",
  description: "Verify your identity to unlock withdrawals and higher limits"
}

export default async function VerificationPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) redirect("/auth/login")

  // Get profile with KYC status
  const { data: profile } = await supabase
    .from("my_profile")
    .select(`
      id,
      full_name,
      email,
      kyc_status,
      kyc_verified,
      kyc_submitted_at,
      kyc_rejection_reason,
      tax_form_status,
      country
    `)
    .eq("id", user.id)
    .single()

  // Get latest KYC session if exists
  const { data: kycSession } = await supabase
    .from("kyc_sessions")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single()

  // Latest W-9 and latest W-8BEN, kept apart: a player files one or the other (migration 116).
  const { data: forms } = await supabase
    .from("tax_forms")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
  const formKind = (t: string | null | undefined) => (t ?? "").toLowerCase().replace("-", "")
  const taxForm = (forms ?? []).find((f) => formKind(f.form_type) === "w9") ?? null
  const w8Form = (forms ?? []).find((f) => formKind(f.form_type) === "w8ben") ?? null

  // Check if user needs tax form (US residents earning over $600)
  const { data: earnings } = await supabase
    .from("player_payouts")
    .select("gross_amount_cents")
    .eq("player_id", user.id)
    .eq("status", "completed")
    .gte("created_at", `${new Date().getFullYear()}-01-01`)

  const payoutCents = earnings?.reduce((sum, e) => sum + e.gross_amount_cents, 0) ?? 0

  // Tournament prizes (MAJH Points at face value) count too: REWARDS-001 §6 asks for a
  // W-9 at $600 of prizes, reminds at $1,200, and holds prizes from $1,800 (D-018).
  const { data: mine } = await supabase.rpc("my_rewards")
  const w9 = (mine as { w9?: { prize_total_cents?: number; stage?: string; foreign_held_points?: number } } | null)?.w9 ?? null
  const prizeCents = Number(w9?.prize_total_cents ?? 0)
  const prizeStage = w9?.stage ?? "none"
  const yearlyEarnings = payoutCents + prizeCents
  const country = (profile?.country ?? "").trim()
  const countryIsUs = country === "US" || country === "United States"
  const countryKnown = country.length > 0
  // Not a US person: a W-8BEN instead of a W-9; prizes are held for a tax review (D-021).
  const isForeign = prizeStage === "foreign" || !!w8Form || (countryKnown && !countryIsUs)
  const needsTaxForm =
    ((profile?.country === "US" || profile?.country === "United States") && payoutCents >= 60000) || // $600
    ["request", "reminder", "required"].includes(prizeStage)

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Identity Verification</h1>
        <p className="text-muted-foreground">
          Verify your identity to unlock withdrawals and access higher limits
        </p>
      </div>

      {/* Benefits Section */}
      <VerificationBenefits 
        isVerified={profile?.kyc_verified ?? false}
        kycStatus={profile?.kyc_status ?? "not_started"}
      />

      {/* Main Verification Card */}
      <KycVerificationCard 
        profile={profile}
        kycSession={kycSession}
      />

      {/* W-9 for US persons (only if needed or already submitted) */}
      {(taxForm || (needsTaxForm && !isForeign)) && (
        <TaxFormCard 
          taxForm={taxForm}
          profile={profile}
          yearlyEarnings={yearlyEarnings}
          prizeCents={prizeCents}
          prizeStage={prizeStage}
        />
      )}

      {/* W-8BEN for everyone else - also offered when a form is needed and the country is unknown */}
      {(isForeign || (needsTaxForm && !taxForm && !countryKnown)) && (
        <W8benFormCard
          form={w8Form}
          defaultName={profile?.full_name}
          defaultCountry={countryIsUs ? null : country}
          heldPoints={Number(w9?.foreign_held_points ?? 0)}
        />
      )}
    </div>
  )
}
