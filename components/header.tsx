import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { Logo } from "@/components/logo"
import { Button } from "@/components/ui/button"
import { HeaderMobileMenu } from "@/components/header-mobile-menu"
import { NotificationBellWithPanel } from "@/components/notifications/notification-bell"
import { CartButton } from "@/components/stores/cart-button"
import { ExploreMenu } from "@/components/site/explore-menu"
import { loadDirectory, visibleDirectory } from "@/lib/site-directory"

const NAV_ITEMS = [
  { label: "Esports", href: "/esports" },
  { label: "Play", href: "/play" },
  { label: "Live", href: "/live" },
  { label: "VODs", href: "/live/vods" },
  { label: "Clips", href: "/clips" },
  { label: "Bar / Cafe", href: "/bar-cafe" },
  { label: "CARBARDMV", href: "/carbardmv" },
  { label: "News", href: "/news" },
  { label: "Community", href: "/community" },
]

export async function Header() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  // every section and its pages (migration 239); signed-out visitors see the public sections
  const menu = visibleDirectory(await loadDirectory()).filter((s) => s.key !== "system")
    .map((s) => ({ key: s.key, label: s.label, pages: s.pages.slice(0, 12).map((p) => ({ path: p.path, title: p.title })) }))

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4">
        <div className="flex items-center gap-8">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
            <ExploreMenu sections={menu} />
          </nav>
        </div>
        <div className="hidden items-center gap-3 md:flex">
          {user ? (
            <>
              <CartButton />
              <NotificationBellWithPanel />
              <Button asChild size="sm">
                <Link href="/dashboard">Dashboard</Link>
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/auth/login">Log In</Link>
              </Button>
              <Button size="sm" asChild>
                <Link href="/auth/sign-up">Sign Up</Link>
              </Button>
            </>
          )}
        </div>
        <HeaderMobileMenu isLoggedIn={!!user} />
      </div>
    </header>
  )
}
