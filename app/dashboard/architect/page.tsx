import { redirect } from "next/navigation"
import { requireAdmin } from "@/lib/auth/require-admin"
import ArchitectTabs from "./architect-tabs"

export default async function ArchitectPage() {
  const auth = await requireAdmin()
  if ("error" in auth) {
    redirect("/auth/login?next=/dashboard/architect")
  }

  return (
    <main className="min-h-screen bg-background text-foreground font-sans">
      <div className="max-w-7xl mx-auto p-6">
        {/* Page Header */}
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-foreground tracking-tight">Architect</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Database schema, RLS policies, and AI-assisted architecture
          </p>
        </div>

        {/*
          The tab chrome used to live here as three <a href="#…"> links with
          no targets and no handler, above an unconditionally rendered
          <ArchitectClient />. Tab state needs a client component and this is
          a server component (it awaits requireAdmin), so the tabs and both
          panels now live in ./architect-tabs.
        */}
        <ArchitectTabs />
      </div>
    </main>
  )
}
