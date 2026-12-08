import Link from "next/link"

/** Shown instead of a 404 when a page needs a business and the person belongs to none. */
export function NoBusiness({ what = "this page" }: { what?: string }) {
  return (
    <div className="flex min-h-[320px] items-center justify-center p-6">
      <div className="max-w-md space-y-2 text-center text-sm text-muted-foreground">
        <p className="text-base font-medium text-foreground">You are not a member of a business yet</p>
        <p>
          {what[0].toUpperCase() + what.slice(1)} belongs to a business on MAJH Events. Ask a business owner to add you
          to their team, or <Link href="/dashboard/role-requests" className="underline">request a role</Link>.
        </p>
      </div>
    </div>
  )
}
