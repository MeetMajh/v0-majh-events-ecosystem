"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Menu, X } from "lucide-react"

/*
  Dashboard header. On phones (below md) the menu button opens the full sidebar (`menu`, the same <DashboardSidebar
  variant="mobile">) in an overlay that scrolls and sits above the bottom tab bar, so every page, the account switcher and
  Sign Out are always reachable. It closes when the page changes.
*/
export function DashboardHeader({ displayName, menu }: { displayName: string; menu?: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const pathname = usePathname()
  useEffect(() => { setMobileOpen(false) }, [pathname])
  useEffect(() => {
    if (!mobileOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = prev }
  }, [mobileOpen])

  return (
    <header className="flex h-14 items-center justify-between border-b border-border px-4 md:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </Button>
        <h1 className="truncate text-sm font-medium text-foreground">
          Welcome back, <span className="text-primary">{displayName}</span>
        </h1>
      </div>

      {mobileOpen && menu && (
        <div className="fixed inset-x-0 bottom-0 top-14 z-[60] overflow-y-auto overscroll-contain bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
          {menu}
        </div>
      )}
    </header>
  )
}
