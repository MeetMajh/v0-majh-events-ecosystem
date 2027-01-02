"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Logo } from "@/components/logo"
import { cn } from "@/lib/utils"
import {
  ToggleRight,
  Store,
  LayoutDashboard,
  User,
  Gift,
  Gamepad2,
  UtensilsCrossed,
  CalendarCheck,
  Monitor,
  LogOut,
  ShieldCheck,
  Package,
  ClipboardList,
  Warehouse,
  Users,
  CreditCard,
  Truck,
  FileText,
  Receipt,
  UserCheck,
  Clock,
  BarChart3,
  Boxes,
  Filter,
  Mail,
  Settings,
  Newspaper,
  Trophy,
  Joystick,
  Wallet,
  DollarSign,
  Megaphone,
  Video,
  TrendingUp,
  Activity,
  Radio,
  Tv,
  Sliders,
  Ticket,
  QrCode,
  Key,
  Shield,
  type LucideIcon,
  LifeBuoy,
  Layers,
  BadgeDollarSign,
  HandCoins,
} from "lucide-react"
import { signOut } from "@/lib/actions"
import { Button } from "@/components/ui/button"
import { getRoleDisplayName, getRoleBadgeColor } from "@/lib/authorization-shared"

// Types for navigation items
interface NavItem {
  label: string
  href: string
  icon: LucideIcon
  disabled?: boolean
}

interface NavSection {
  id: string
  title: string
  items: NavItem[]
  // Function to determine if this section should be visible
  isVisible: (permissions: SidebarPermissions) => boolean
  // Function to filter items based on permissions
  filterItems?: (items: NavItem[], permissions: SidebarPermissions) => NavItem[]
}

// Permission flags passed from server component
export interface SidebarPermissions {
  isStaff: boolean
  isManager: boolean
  isOwner: boolean
  canOrganize: boolean
  canManageUsers: boolean
  canManageFinancials: boolean
  canAccessAdmin: boolean
  canAccessCarBardMV: boolean
  canManagePermissions: boolean
  canCreateBroadcasts: boolean
  isPlatformLevel: boolean
  isTenantLevel: boolean
  /** Designated TO or moderator on at least one tournament (migration 146). */
  isTournamentStaff?: boolean
}

// Base navigation items (visible to all users)
const BASE_NAV_ITEMS: NavItem[] = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "Profile", href: "/dashboard/profile", icon: User },
  { label: "MAJH Studio", href: "/dashboard/studio", icon: Tv },
  { label: "Go Live (OBS)", href: "/dashboard/stream", icon: Radio },
  { label: "Lower thirds", href: "/dashboard/boards", icon: Layers },
  { label: "Sponsors", href: "/dashboard/sponsors", icon: BadgeDollarSign },
  { label: "Tips", href: "/dashboard/tips", icon: HandCoins },
  { label: "Predictions", href: "/dashboard/predictions", icon: Layers },
  { label: "VODs and clips", href: "/dashboard/media/library", icon: Video },
  { label: "Help and FAQ", href: "/help", icon: LifeBuoy },
  { label: "Everything on MAJH", href: "/explore", icon: LifeBuoy },
  { label: "My support cases", href: "/dashboard/support", icon: LifeBuoy },
  { label: "My tickets", href: "/dashboard/tickets", icon: Ticket },
  { label: "My store visits", href: "/dashboard/my-store", icon: Store },
  { label: "Game stores", href: "/dashboard/store", icon: Store },
  { label: "Bring your data (businesses)", href: "/dashboard/data", icon: ClipboardList },
  { label: "My membership", href: "/dashboard/membership", icon: Gift },
  { label: "Points & Rewards", href: "/dashboard/rewards", icon: Gift },
  { label: "My Orders", href: "/dashboard/orders", icon: UtensilsCrossed },
  { label: "Esports", href: "/esports", icon: Gamepad2 },
  { label: "My Events", href: "/dashboard/my-events", icon: CalendarCheck },
  { label: "My Bookings", href: "/dashboard/my-bookings", icon: CalendarCheck },
  { label: "Player Portal", href: "/dashboard/player-portal", icon: Joystick },
  { label: "Player Controller", href: "/dashboard/player-controller", icon: Gamepad2 },
  { label: "My Rentals", href: "/dashboard/rentals", icon: Monitor },
]

// All navigation sections with visibility rules
const NAV_SECTIONS: NavSection[] = [
  {
    id: "tournament-organizing",
    title: "Tournament Organizing",
    items: [
      { label: "My Tournaments", href: "/dashboard/tournaments", icon: Trophy },
      { label: "Create Tournament", href: "/dashboard/tournaments/new", icon: CalendarCheck },
    ],
    isVisible: (p) => p.canOrganize,
  },
  {
    id: "tournament-staff",
    title: "Tournament Staff",
    items: [{ label: "Staff Portal", href: "/dashboard/staff", icon: LifeBuoy }],
    isVisible: (p) => p.canOrganize || !!p.isTournamentStaff,
  },
  {
    id: "advertising",
    title: "Advertising",
    items: [
      { label: "Ads Manager", href: "/dashboard/ads", icon: Megaphone },
      { label: "Create Campaign", href: "/dashboard/ads/create", icon: Megaphone },
    ],
    isVisible: (p) => p.canOrganize,
  },
  {
    id: "ticketing",
    title: "Ticketing",
    items: [
      { label: "Events & Ticketing", href: "/dashboard/ticketing", icon: Ticket },
      { label: "Check-In Scanner", href: "/dashboard/ticketing/scanner", icon: QrCode },
    ],
    isVisible: (p) => p.canOrganize,
  },
  {
    id: "financials",
    title: "Financials",
    items: [
      { label: "Financial Dashboard", href: "/dashboard/financial", icon: Wallet },
      { label: "Transactions", href: "/dashboard/financial/transactions", icon: DollarSign },
      { label: "API Keys", href: "/dashboard/financial/api-keys", icon: Key },
      { label: "Payout Methods", href: "/dashboard/financials/payout-methods", icon: CreditCard },
      { label: "Sales on our behalf", href: "/dashboard/my-sales", icon: DollarSign },
    ],
    isVisible: () => true, // Visible to all users (their own financials)
  },
  {
    id: "organization",
    title: "Organization",
    items: [
      { label: "Team Management", href: "/dashboard/team", icon: Users },
      { label: "Permission Manager", href: "/dashboard/admin/permissions", icon: Shield },
      { label: "Admin Console Access", href: "/dashboard/admin/console-access", icon: Shield },
    ],
    isVisible: (p) => p.isManager || p.canManagePermissions,
    filterItems: (items, p) => {
      return items.filter(item => {
        if (item.href === "/dashboard/admin/permissions"
            || item.href === "/dashboard/admin/console-access") {
          return p.canManagePermissions
        }
        return true
      })
    },
  },
  {
    id: "creator",
    title: "Creator",
    items: [
      { label: "Creator Analytics", href: "/dashboard/creator/analytics", icon: TrendingUp },
    ],
    isVisible: () => true,
  },
  {
    id: "settings",
    title: "Settings",
    items: [
      { label: "Identity Verification", href: "/dashboard/settings/verification", icon: ShieldCheck },
    ],
    isVisible: () => true,
  },
  {
    id: "staff",
    title: "Staff",
    items: [
      { label: "Admin Overview", href: "/dashboard/admin", icon: ShieldCheck },
      { label: "Site Settings", href: "/dashboard/admin/site", icon: Settings },
      { label: "Tournaments", href: "/dashboard/admin/tournaments", icon: Trophy },
      { label: "TO Requests", href: "/dashboard/admin/organizers", icon: UserCheck },
      { label: "News Articles", href: "/dashboard/admin/news", icon: Newspaper },
      { label: "Help and FAQ", href: "/dashboard/admin/help", icon: LifeBuoy },
      { label: "Video storage", href: "/dashboard/media/storage", icon: Video },
      { label: "Video retention rules", href: "/dashboard/admin/media-retention", icon: Video },
      { label: "Live and recording usage", href: "/dashboard/admin/media-usage", icon: Video },
      { label: "MAJH Recorder", href: "/dashboard/admin/recorder", icon: Video },
      { label: "Pathways", href: "/dashboard/admin/pathways", icon: LifeBuoy },
      { label: "Spotlight and cameos", href: "/dashboard/admin/spotlight", icon: LifeBuoy },
      { label: "Guardians", href: "/dashboard/admin/guardians", icon: LifeBuoy },
      { label: "Sponsor review", href: "/dashboard/admin/sponsor-review", icon: BadgeDollarSign },
      { label: "Revenue shares", href: "/dashboard/admin/revenue-shares", icon: BadgeDollarSign },
      { label: "Sponsorship orders", href: "/dashboard/admin/placement-orders", icon: BadgeDollarSign },
      { label: "Payments", href: "/dashboard/admin/payments", icon: CreditCard },
      { label: "Membership programs", href: "/dashboard/membership/admin", icon: Gift },
      { label: "Support desk", href: "/dashboard/support/desk", icon: LifeBuoy },
      { label: "Menu Items", href: "/dashboard/admin/menu", icon: Package },
      { label: "Inventory", href: "/dashboard/admin/inventory", icon: Warehouse },
      { label: "Orders", href: "/dashboard/admin/orders", icon: ClipboardList },
      { label: "POS Terminal", href: "/dashboard/pos", icon: CreditCard },
      { label: "Kitchen Display", href: "/dashboard/kds", icon: ClipboardList },
      { label: "All Users", href: "/dashboard/admin/users", icon: UserCheck },
      { label: "Staff", href: "/dashboard/admin/staff", icon: Users },
    ],
    isVisible: (p) => p.isStaff || p.canAccessAdmin,
    filterItems: (items, p) => {
      return items.filter(item => {
        // Staff and Users pages only for managers+
        if (item.href === "/dashboard/admin/staff" && !p.isManager) return false
        if (item.href === "/dashboard/admin/users" && !p.isManager) return false
        // Menu and Inventory management only for managers+
        if (item.href === "/dashboard/admin/menu" && !p.isManager) return false
        if (item.href === "/dashboard/admin/inventory" && !p.isManager) return false
        return true
      })
    },
  },
  {
    id: "admin-financials",
    title: "Admin Financials",
    items: [
      { label: "Financial Overview", href: "/dashboard/admin/financials", icon: DollarSign },
      { label: "Reconciliation", href: "/dashboard/admin/reconciliation", icon: ShieldCheck },
      { label: "Rewards & Points", href: "/dashboard/admin/rewards", icon: Gift },
      { label: "Compliance", href: "/dashboard/admin/compliance", icon: ShieldCheck },
      { label: "Control Panel", href: "/dashboard/admin/control-panel", icon: Sliders },
      { label: "Switchboard", href: "/dashboard/admin/switchboard", icon: ToggleRight },
      { label: "Stream Sources", href: "/dashboard/admin/streams", icon: Tv },
      { label: "Broadcast Control", href: "/dashboard/admin/broadcast", icon: Radio },
      { label: "Ops Command Center", href: "/dashboard/admin/ops", icon: Activity },
    ],
    isVisible: (p) => p.isStaff || p.canAccessAdmin || p.canManageFinancials,
  },
  {
    id: "carbardmv",
    title: "CARBARDMV",
    items: [
      { label: "CB Overview", href: "/dashboard/carbardmv", icon: Truck },
      { label: "Event Bookings", href: "/dashboard/carbardmv/events", icon: CalendarCheck },
      { label: "Catering", href: "/dashboard/carbardmv/catering", icon: UtensilsCrossed },
      { label: "Rentals", href: "/dashboard/carbardmv/rentals", icon: Monitor },
      { label: "Clients (CRM)", href: "/dashboard/carbardmv/clients", icon: UserCheck },
      { label: "Segments", href: "/dashboard/carbardmv/segments", icon: Filter },
      { label: "Marketing", href: "/dashboard/carbardmv/marketing", icon: Mail },
      { label: "Proposals", href: "/dashboard/carbardmv/proposals", icon: FileText },
      { label: "Invoices", href: "/dashboard/carbardmv/invoices", icon: Receipt },
      { label: "Staff Schedule", href: "/dashboard/carbardmv/staff", icon: Clock },
      { label: "Prep Lists", href: "/dashboard/carbardmv/prep", icon: ClipboardList },
      { label: "Inventory", href: "/dashboard/carbardmv/inventory", icon: Boxes },
      { label: "Reports", href: "/dashboard/carbardmv/reports", icon: BarChart3 },
    ],
    isVisible: (p) => p.isStaff || p.canAccessCarBardMV,
  },
]

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const isActive = item.href === "/dashboard"
    ? pathname === "/dashboard"
    : pathname.startsWith(item.href)

  return (
    <Link
      href={item.disabled ? "#" : item.href}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
        isActive
          ? "bg-sidebar-accent text-sidebar-primary"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
        item.disabled && "pointer-events-none opacity-40"
      )}
      aria-current={isActive ? "page" : undefined}
      aria-disabled={item.disabled}
      onClick={item.disabled ? (e) => e.preventDefault() : undefined}
    >
      <item.icon className="h-4 w-4" />
      {item.label}
      {item.disabled && (
        <span className="ml-auto rounded bg-sidebar-accent px-1.5 py-0.5 text-[10px] text-sidebar-foreground/50">
          Soon
        </span>
      )}
    </Link>
  )
}

export function DashboardSidebar({
  displayName,
  email,
  userRole,
  permissions,
  variant = "desktop",
}: {
  displayName: string
  email: string
  userRole?: string | null
  permissions: SidebarPermissions
  /* "mobile": the same menu inside the header's full-screen overlay on phones (scrolls, sits above the bottom tab bar) */
  variant?: "desktop" | "mobile"
}) {
  const pathname = usePathname()

  // Get visible sections based on permissions
  const visibleSections = NAV_SECTIONS.filter(section => section.isVisible(permissions))
    .map(section => ({
      ...section,
      items: section.filterItems ? section.filterItems(section.items, permissions) : section.items,
    }))
    .filter(section => section.items.length > 0)

  return (
    <aside className={variant === "mobile"
      ? "flex min-h-full flex-col bg-sidebar"
      // tablets (md to lg) show both this sidebar and the bottom tab bar: keep the foot (name, profiles, sign out) above the bar
      : "sticky top-0 hidden h-[100dvh] w-64 flex-col border-r border-sidebar-border bg-sidebar pb-[calc(4rem+env(safe-area-inset-bottom))] md:flex lg:pb-0"}>
      {variant === "desktop" && (
        <div className="p-4">
          <Logo />
        </div>
      )}

      <nav 
        className={cn("flex flex-1 flex-col gap-1 px-3 py-2", variant === "desktop" && "overflow-y-auto")} 
        aria-label="Dashboard navigation"
      >
        {/* Base navigation items */}
        {BASE_NAV_ITEMS.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}

        {/* Dynamic sections based on permissions */}
        {visibleSections.map((section) => (
          <div key={section.id}>
            <div className="my-3 border-t border-sidebar-border" />
            <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/40">
              {section.title}
            </p>
            {section.items.map((item) => (
              <NavLink key={item.href} item={item} pathname={pathname} />
            ))}
          </div>
        ))}
      </nav>

      <div className="border-t border-sidebar-border p-4">
        <Link href="/dashboard/profile#accounts" className="mb-3 block rounded-md p-1 -m-1 hover:bg-sidebar-accent" title="Profile and switch account">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-sidebar-foreground">{displayName}</p>
            {userRole && (
              <span className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-medium",
                getRoleBadgeColor(userRole)
              )}>
                {getRoleDisplayName(userRole)}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-sidebar-foreground/50">{email}</p>
          <p className="text-[10px] text-primary">Switch account</p>
        </Link>
        <form action={signOut}>
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-sidebar-foreground/70 hover:text-sidebar-foreground">
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </form>
      </div>
    </aside>
  )
}
