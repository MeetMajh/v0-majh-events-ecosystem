import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { ProfileForm } from "@/components/dashboard/profile-form"
import { RoleRequestDialog } from "@/components/dashboard/role-request-dialog"
import { Badge } from "@/components/ui/badge"
import { DiscordConnect } from "@/components/profile/discord-connect"
import { discordConfig } from "@/lib/discord/core"
import { AccountSwitcher, MyBusinesses } from "@/components/profile/account-switcher"

export const metadata = { title: "Profile" }

export default async function ProfilePage(props: {
  searchParams: Promise<{ error?: string; success?: string }>
}) {
  const searchParams = await props.searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect("/auth/login")

  const { data: profile } = await supabase
    .from("my_profile")
    .select("*")
    .eq("id", user.id)
    .single()
  const { data: discord } = await supabase.from("discord_accounts").select("discord_username").eq("user_id", user.id).maybeSingle()
  const { data: businesses } = await supabase.rpc("my_businesses")
  const shownName = profile?.display_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || user.email?.split("@")[0] || "Me"

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-foreground">Profile</h2>
        <p className="text-muted-foreground">Manage your personal information and preferences</p>
      </div>

      {searchParams.error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3">
          <p className="text-sm text-destructive">{searchParams.error}</p>
        </div>
      )}

      {searchParams.success && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="text-sm text-primary">Profile updated successfully.</p>
        </div>
      )}

      <AccountSwitcher currentId={user.id} currentEmail={user.email ?? ""} currentName={shownName} />
      <MyBusinesses rows={(businesses as Array<{ tenant_id: string; name: string; slug: string; role: string }> | null) ?? []} />

      {/* Role Display and Request Section */}
      <div className="rounded-lg border border-border bg-card p-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <h3 className="text-lg font-semibold text-foreground">Account Role</h3>
            <div className="flex items-center gap-3">
              {profile?.role ? (
                <>
                  <Badge variant="secondary" className="text-base capitalize">
                    {profile.role}
                  </Badge>
                  <p className="text-sm text-muted-foreground">
                    You currently have the <strong>{profile.role}</strong> role.
                  </p>
                </>
              ) : (
                <>
                  <Badge variant="outline" className="text-base">
                    No Role
                  </Badge>
                  <p className="text-sm text-muted-foreground">
                    You don't have a role assigned yet. Request one to unlock features.
                  </p>
                </>
              )}
            </div>
          </div>
          <RoleRequestDialog currentRole={profile?.role || null} />
        </div>
      </div>

      <DiscordConnect
        linked={discord ?? (() => {
          // signed in with Discord counts as connected (migration 174)
          const id = user.identities?.find((x) => x.provider === "discord")
          return id ? { discord_username: (id.identity_data?.full_name ?? id.identity_data?.name ?? null) as string | null } : null
        })()}
        ready={discordConfig().ready}
      />

      <ProfileForm
        profile={{
          first_name: profile?.first_name || "",
          last_name: profile?.last_name || "",
          username: profile?.username || "",
          phone: profile?.phone || "",
          birthday: profile?.birthday || "",
          address_line1: profile?.address_line1 || "",
          address_line2: profile?.address_line2 || "",
          city: profile?.city || "",
          state: profile?.state || "",
          zip_code: profile?.zip_code || "",
          marketing_email_opt_in: profile?.marketing_email_opt_in ?? false,
          marketing_sms_opt_in: profile?.marketing_sms_opt_in ?? false,
        }}
        email={user.email || ""}
      />
    </div>
  )
}
