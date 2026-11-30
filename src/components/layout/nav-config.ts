import type { ComponentType } from "react"
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  Calendar,
  CalendarOff,
  CreditCard,
  FileText,
  GraduationCap,
  Home,
  Inbox,
  LayoutDashboard,
  ClipboardList,
  Clapperboard,
  Globe,
  Lock,
  MapPin,
  Megaphone,
  MessageSquare,
  PlayCircle,
  Settings,
  ShoppingBag,
  Tag,
  Ticket,
  Trophy,
  UserCircle,
} from "lucide-react"

export type NavLink = {
  /** Where the link goes. May carry a query (for a tab of a page), e.g. "/studio/marketing?tab=offers". */
  href: string
  label: string
  /** New menu: the name to show instead where the Classes page also lists events and pop-ups. */
  labelWithEvents?: string
  icon: ComponentType<{ className?: string }>
}

export type NavGroup = {
  title: string
  links: NavLink[]
  /** A few plain words after the title, e.g. "what clients book". New menu only. */
  hint?: string
  /** Starts folded away until the owner opens it or lands on one of its pages. New menu only. */
  collapsedByDefault?: boolean
}

export const studioLinkGroups: NavGroup[] = [
  {
    title: "Overview",
    links: [
      { href: "/studio", label: "Dashboard", icon: LayoutDashboard },
      { href: "/studio/inbox", label: "Inbox", icon: Inbox },
      { href: "/studio/reports", label: "Reports", icon: BarChart3 },
      { href: "/studio/task-tracker", label: "Task Tracker", icon: ClipboardList },
    ],
  },
  {
    title: "Operations",
    links: [
      { href: "/studio/schedule", label: "Schedule", icon: Calendar },
      { href: "/studio/classes", label: "Classes", icon: BookOpen },
      { href: "/studio/class-flows", label: "Class Flows", icon: PlayCircle },
      { href: "/studio/locations", label: "Locations", icon: MapPin },
    ],
  },
  {
    title: "People",
    links: [
      { href: "/studio/clients", label: "Clients", icon: UserCircle },
      { href: "/studio/teachers", label: "Teachers", icon: GraduationCap },
      { href: "/studio/community", label: "Community", icon: MessageSquare },
    ],
  },
  {
    title: "Commerce",
    links: [
      { href: "/studio/payments", label: "Payments", icon: CreditCard },
      // Only shown to studios with Accounting switched on (see the sidebar's module filter).
      { href: "/studio/accounting", label: "Accounting", icon: Calculator },
      { href: "/studio/invoices", label: "Invoices", icon: FileText },
      { href: "/studio/employees", label: "Employees", icon: UserCircle },
      { href: "/studio/employees/time-off", label: "Time Off", icon: Calendar },
      { href: "/studio/store", label: "Store", icon: ShoppingBag },
    ],
  },
  {
    title: "Growth",
    links: [
      { href: "/studio/marketing", label: "Marketing", icon: Megaphone },
      // Only shown to studios with the Ads switch on (see the sidebar's module filter).
      { href: "/studio/marketing/ads", label: "Ads", icon: Clapperboard },
      { href: "/studio/leaderboards", label: "Leaderboards", icon: Trophy },
    ],
  },
  {
    title: "Content",
    links: [{ href: "/studio/vault", label: "The Vault", icon: Lock }],
  },
  {
    title: "Settings",
    links: [{ href: "/studio/settings", label: "Settings", icon: Settings }],
  },
]

// The new menu ("New menu and home page" switch), grouped around a studio's day. Every page stays
// at the address it has today. Pages that had no menu entry are now one click away: Events &
// pop-ups, the Booking page, Memberships & packs (the products page) and Offers & codes.
export const studioMenuGroups: NavGroup[] = [
  {
    title: "Today",
    links: [
      { href: "/studio", label: "Home", icon: Home },
      { href: "/studio/schedule", label: "Schedule", icon: Calendar },
      { href: "/studio/inbox", label: "Inbox", icon: Inbox },
    ],
  },
  {
    title: "Booking",
    hint: "What clients book",
    links: [
      // One link for both (Charlie, 29 Nov): the page itself switches between classes and events
      // and pop-ups, so a second menu item for events only repeated it. The old address
      // /studio/classes?view=events still opens the events side of the page.
      { href: "/studio/classes", label: "Classes", labelWithEvents: "Classes & events", icon: BookOpen },
      { href: "/studio/booking-flow", label: "Booking page", icon: Globe },
      { href: "/studio/locations", label: "Locations", icon: MapPin },
    ],
  },
  {
    title: "Memberships & offers",
    hint: "How they pay for it",
    links: [
      { href: "/studio/products", label: "Memberships & packs", icon: Ticket },
      // Its own section (the offers page), no longer a tab of Marketing. Old links redirect there.
      { href: "/studio/offers", label: "Offers & codes", icon: Tag },
    ],
  },
  {
    title: "Clients",
    links: [
      { href: "/studio/clients", label: "Clients", icon: UserCircle },
      { href: "/studio/community", label: "Community", icon: MessageSquare },
    ],
  },
  {
    title: "Marketing",
    links: [
      { href: "/studio/marketing", label: "Marketing", icon: Megaphone },
      // Only shown to studios with the Ads switch on (see the sidebar's module filter).
      { href: "/studio/marketing/ads", label: "Ads", icon: Clapperboard },
      { href: "/studio/vault", label: "The Vault", icon: Lock },
      { href: "/studio/leaderboards", label: "Leaderboards", icon: Trophy },
    ],
  },
  {
    title: "Money",
    links: [
      { href: "/studio/reports", label: "Reports", icon: BarChart3 },
      { href: "/studio/payments", label: "Payments", icon: CreditCard },
      // Only shown to studios with Accounting switched on (see the sidebar's module filter).
      { href: "/studio/accounting", label: "Accounting", icon: Calculator },
      { href: "/studio/store", label: "Store", icon: ShoppingBag },
    ],
  },
  {
    title: "Team",
    collapsedByDefault: true,
    links: [
      { href: "/studio/teachers", label: "Teachers", icon: GraduationCap },
      { href: "/studio/class-flows", label: "Class flows", icon: PlayCircle },
      { href: "/studio/employees/time-off", label: "Time off", icon: CalendarOff },
      { href: "/studio/invoices", label: "Invoices", icon: FileText },
      { href: "/studio/employees", label: "Employees", icon: Briefcase },
    ],
  },
]

// Always in view at the foot of the new menu, above the signed-in person.
export const studioMenuFooterLinks: NavLink[] = [
  { href: "/studio/task-tracker", label: "Task tracker", icon: ClipboardList },
  { href: "/studio/settings", label: "Settings", icon: Settings },
]

// New menu only: pages that sit under Settings by address but belong to another part of the menu.
// While one is open, the menu highlights the link it belongs to (and opens that group).
export const studioMenuAliases: ReadonlyArray<{ prefix: string; href: string }> = [
  { prefix: "/studio/settings/emails", href: "/studio/marketing" },
  { prefix: "/studio/settings/email", href: "/studio/marketing" },
  { prefix: "/studio/settings/forms", href: "/studio/clients" },
  { prefix: "/studio/settings/payment-providers", href: "/studio/payments" },
  { prefix: "/studio/employees/payroll", href: "/studio/employees" },
  { prefix: "/studio/activity", href: "/studio" },
]

/** The address the new menu treats a page as, so pages listed above highlight the right link. */
export function resolveMenuAlias(pathname: string) {
  const alias = studioMenuAliases.find((entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`))
  return alias ? alias.href : pathname
}

/** The page part of a menu link, without any "?tab=..." query. */
export function navLinkPath(href: string) {
  const queryStart = href.indexOf("?")
  return queryStart === -1 ? href : href.slice(0, queryStart)
}

export const studioLinks = studioLinkGroups.flatMap((group) => group.links)
export const defaultWorkingLinkHrefs = ["/studio/reports", "/studio/schedule", "/studio/inbox", "/studio"]
export const studioLinkHrefs = studioLinks.map((link) => link.href)

export function mapStudioHrefToDemo(href: string) {
  if (href === "/studio") {
    return "/demo"
  }

  if (href.startsWith("/studio/")) {
    return href.replace("/studio/", "/demo/")
  }

  return href
}
