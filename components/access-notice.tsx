import Link from "next/link"
import { Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

/*
  What a restricted page shows instead of a 404 or a blank screen: what this is, why this person
  can't open it, and where to go. Use it wherever access is refused (founder rule, 2026-12-14:
  "if a link or a page is access restricted, a clear reason why should be posted").
*/
export function AccessNotice({
  title,
  reason,
  backHref = "/dashboard",
  backLabel = "Back to dashboard",
  action,
}: {
  title: string
  reason: string
  backHref?: string
  backLabel?: string
  action?: { href: string; label: string }
}) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center p-4">
      <Card className="max-w-md">
        <CardContent className="space-y-4 p-6 text-center">
          <Lock className="mx-auto h-10 w-10 text-muted-foreground" />
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{reason}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {action && (
              <Button asChild><Link href={action.href}>{action.label}</Link></Button>
            )}
            <Button asChild variant="outline"><Link href={backHref}>{backLabel}</Link></Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
