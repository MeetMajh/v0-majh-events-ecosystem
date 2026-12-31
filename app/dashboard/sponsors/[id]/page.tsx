import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { AccessNotice } from "@/components/access-notice"
import { Button } from "@/components/ui/button"
import { SponsorDesk, type Sponsor } from "@/components/overlay/sponsor-desk"
import { ConversionTracking, SponsorOrders } from "@/components/overlay/placement-orders"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sponsor | MAJH" }

/* /dashboard/sponsors/<id>: one sponsor account (members only; platform admins see all through my_sponsors' check). */
export default async function SponsorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/auth/login?next=/dashboard/sponsors/${id}`)
  const { data } = await supabase.rpc("my_sponsors")
  const sponsor = ((data as Sponsor[] | null) ?? []).find((s) => s.id === id)
  if (!sponsor) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <AccessNotice title="You aren't on this sponsor account" reason="Only the people its owner added can open a sponsor account. Ask an owner to add you." backHref="/dashboard/sponsors" />
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-6xl space-y-3 p-3 sm:p-6">
      <Button asChild variant="ghost" size="sm"><Link href="/dashboard/sponsors"><ArrowLeft className="mr-2 h-4 w-4" />Sponsors</Link></Button>
      <div className="flex items-center gap-3">
        {sponsor.logo_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={sponsor.logo_url} alt="" className="h-12 w-20 rounded bg-muted object-contain p-1" />}
        <div><h1 className="text-2xl font-bold">{sponsor.name}</h1><p className="text-sm text-muted-foreground">You are {sponsor.role === "manager" ? "a manager" : `an ${sponsor.role}`}{sponsor.sponsor_class === "house" ? " · House sponsor (a MAJH business promoting itself)" : sponsor.sponsor_class === "related_party" ? " · Related party (kept out of outside-sponsor figures)" : ""}</p></div>
      </div>
      <SponsorOrders sponsorId={sponsor.id} sponsorClass={sponsor.sponsor_class} />
      <SponsorDesk sponsor={sponsor} />
      {sponsor.sponsor_class !== "house" && <ConversionTracking sponsorId={sponsor.id} canManage={sponsor.role === "owner" || sponsor.role === "manager"} />}
    </div>
  )
}
