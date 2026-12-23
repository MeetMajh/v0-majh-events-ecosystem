import type { Metadata } from "next"
import { AccessNotice } from "@/components/access-notice"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { TipForm } from "@/components/tips/tip-form"
import { createClient } from "@/lib/supabase/server"
import { tipReason, type TipProfile } from "@/lib/tips"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Send a tip | MAJH" }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/* /tip/<user>: the shareable tip page (migration 211). Shows what the recipient gets before the viewer pays. */
export default async function TipPage({ params, searchParams }: {
  params: Promise<{ user: string }>; searchParams: Promise<{ tipped?: string; tip_cancelled?: string }>
}) {
  const { user } = await params
  const sp = await searchParams
  if (!UUID.test(user)) return <AccessNotice title="No such tip page" reason="This tip link isn't complete. Ask the streamer for their link again." backHref="/live" backLabel="See who's live" />
  const supabase = await createClient()
  const { data } = await supabase.rpc("tip_profile", { p_user: user })
  const profile = data as TipProfile | null
  if (!profile || profile.reason === "no_such_person") {
    return <AccessNotice title="No such tip page" reason="That person isn't on MAJH." backHref="/live" backLabel="See who's live" />
  }
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 py-10">
      <Card>
        <CardHeader className="items-center text-center">
          {profile.avatar_url && /* eslint-disable-next-line @next/next/no-img-element */ <img src={profile.avatar_url} alt="" className="h-16 w-16 rounded-full object-cover" />}
          <CardTitle>Tip {profile.name ?? "this streamer"}</CardTitle>
          <CardDescription>MAJH takes nothing from tips. By card, only the card company&apos;s fee comes off.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {sp.tipped && (
            <p className="rounded-md bg-green-500/10 px-3 py-2 text-sm text-green-600">
              Thank you. Tip {sp.tipped} went through.{profile.thanks ? ` "${profile.thanks}" - ${profile.name}` : ""}
            </p>
          )}
          {sp.tip_cancelled && <p className="rounded-md bg-muted px-3 py-2 text-sm">The card payment was cancelled. Nothing was charged.</p>}
          {profile.accepts ? <TipForm profile={profile} /> : <p className="text-sm text-muted-foreground">{tipReason(profile.reason)}</p>}
        </CardContent>
      </Card>
    </div>
  )
}
