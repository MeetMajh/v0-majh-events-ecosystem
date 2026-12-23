import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { DashboardSidebar, type SidebarPermissions } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/dashboard-header"
import { MobileNav, MobileNavSpacer } from "@/components/esports/mobile-nav"
import { Toaster } from "sonner"
import { getUserPermissions } from "@/lib/authorization"

export const metadata = { title: "Dashboard" }

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/auth/login")
  }

  // Get user profile and permissions using the unified authorization system
  const [{ data: profile }, permissions, { count: staffSeats }] = await Promise.all([
    supabase.from("my_profile").select("*").eq("id", user.id).single(),
    getUserPermissions(),
    supabase.from("tournament_staff").select("tournament_id", { count: "exact", head: true }).eq("user_id", user.id),
  ])

  const displayName = profile?.first_name
    ? `${profile.first_name} ${profile.last_name || ""}`.trim()
    : user.email?.split("@")[0] || "User"

  // Build sidebar permissions from unified permissions
  const sidebarPermissions: SidebarPermissions = {
    isStaff: permissions?.isStaff ?? false,
    isManager: permissions?.isManager ?? false,
    isOwner: permissions?.isOwner ?? false,
    canOrganize: permissions?.canOrganize ?? false,
    canManageUsers: permissions?.canManageUsers ?? false,
    canManageFinancials: permissions?.canManageFinancials ?? false,
    canAccessAdmin: permissions?.canAccessAdmin ?? false,
    canAccessCarBardMV: permissions?.canAccessCarBardMV ?? false,
    canManagePermissions: permissions?.canManagePermissions ?? false,
    canCreateBroadcasts: permissions?.canCreateBroadcasts ?? false,
    isPlatformLevel: permissions?.isPlatformLevel ?? false,
    isTenantLevel: permissions?.isTenantLevel ?? false,
    isTournamentStaff: (staffSeats ?? 0) > 0,
  }

  return (
    <div className="flex min-h-screen bg-background">
      <DashboardSidebar
        displayName={displayName}
        email={user.email || ""}
        userRole={permissions?.unifiedRole ?? null}
        permissions={sidebarPermissions}
      />
      {/* min-w-0: on phones a wide child (a long title, a button row) must not push the page past the screen */}
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader displayName={displayName} menu={
          <DashboardSidebar variant="mobile" displayName={displayName} email={user.email || ""}
            userRole={permissions?.unifiedRole ?? null} permissions={sidebarPermissions} />
        } />
        <main className="min-w-0 flex-1 p-3 pb-20 sm:p-6 lg:pb-6">{children}</main>
        <MobileNavSpacer />
      </div>
      <MobileNav />
      <Toaster position="top-right" richColors />
    </div>
  )
}
