import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { activeBusiness } from "@/lib/business"
import { NoBusiness } from "@/components/business/no-business"
import { BusinessSwitcher } from "@/components/business/business-switcher"
import { TeamManagement } from "@/components/team/team-management"

export const metadata = {
  title: "Team Management | MAJH Events",
  description: "Manage your organization team members, roles, and access requests",
}

export default async function TeamPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) {
    redirect("/auth/login?next=%2Fdashboard%2Fteam")
  }
  
  // Which business and role: core.memberships via my_businesses() (lib/business.ts).
  const business = await activeBusiness(supabase)
  if (!business?.platformTenantId) return <NoBusiness what="team management" />
  const tenantId = business.platformTenantId
  const userRole = business.role

  // Get tenant info
  const { data: tenant } = await supabase
    .from("tenants")
    .select("id, name, slug")
    .eq("id", tenantId)
    .single()
  
  return (
    <div className="container mx-auto space-y-4 py-6">
      <div className="flex justify-end"><BusinessSwitcher /></div>
      <TeamManagement 
        tenantId={tenantId} 
        tenantName={tenant?.name || "Organization"}
        currentUserId={user.id}
        currentUserRole={userRole || "member"}
      />
    </div>
  )
}
