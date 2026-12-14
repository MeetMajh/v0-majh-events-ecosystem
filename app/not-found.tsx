import Link from "next/link"
import { SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"

export const metadata = { title: "Page not found | MAJH Events" }

/*
  Shown when a page or record doesn't exist. It says what usually causes that and offers real places
  to go, instead of a bare 404 (founder rule, 2026-12-14). Pages that refuse access for a reason use
  <AccessNotice> with that reason instead.
*/
export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="max-w-lg space-y-4 text-center">
        <SearchX className="mx-auto h-12 w-12 text-muted-foreground" />
        <h1 className="text-2xl font-bold">We couldn't find that</h1>
        <p className="text-muted-foreground">Usually one of these:</p>
        <ul className="mx-auto max-w-sm list-disc space-y-1 text-left text-sm text-muted-foreground">
          <li>It was deleted, or its owner made it private.</li>
          <li>It's waiting for review and isn't public yet.</li>
          <li>You need to sign in with the account that owns it.</li>
          <li>The link has a typo or is out of date.</li>
        </ul>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Button asChild><Link href="/">Home</Link></Button>
          <Button asChild variant="outline"><Link href="/esports/tournaments">Tournaments</Link></Button>
          <Button asChild variant="outline"><Link href="/media">Media Hub</Link></Button>
          <Button asChild variant="outline"><Link href="/play">Play</Link></Button>
          <Button asChild variant="ghost"><Link href="/auth/login">Sign in</Link></Button>
        </div>
      </div>
    </div>
  )
}
