import { redirect } from "next/navigation"
import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { MyPredictions, PredictionHistoryCard } from "@/components/overlay/predictions"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Predictions" }

/* /dashboard/predictions (migration 252): your own record of free predictions, and the predictions you've run on your streams. */
export default async function PredictionsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect("/auth/login?next=/dashboard/predictions")
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold">Predictions</h1>
        <p className="text-sm text-muted-foreground">Free, just for fun: nothing is staked, bought or won. <Link href="/help#polls-and-drops" className="underline">How predictions work</Link></p>
      </div>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Your record</CardTitle><CardDescription>Every prediction you&apos;ve made on a MAJH stream.</CardDescription></CardHeader>
        <CardContent><MyPredictions /></CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">On your streams</CardTitle><CardDescription>Predictions you&apos;ve settled, how many viewers called them, and your best predictors. Viewers see the latest on your watch page.</CardDescription></CardHeader>
        <CardContent><PredictionHistoryCard ownerId={user.id} /></CardContent>
      </Card>
    </div>
  )
}
