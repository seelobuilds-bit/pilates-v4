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

// The new menu ("New menu and home page" switch), grouped around a studio's day. Links only:
// every page stays at the address it has today. Two pages that had no menu entry are now one
// click away: Memberships & packs (the booking-flow page) and Offers & codes (a tab of Marketing).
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
    title: "Classes & events",
    hint: "What clients book",
    links: [
      { href: "/studio/classes", label: "Classes & events", icon: BookOpen },
      { href: "/studio/locations", label: "Locations", icon: MapPin },
    ],
  },
  {
    title: "Memberships & offers",
    hint: "How they pay for it",
    links: [
      { href: "/studio/booking-flow", label: "Memberships & packs", icon: Ticket },
      { href: "/studio/marketing?tab=offers", label: "Offers & codes", icon: Tag },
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
