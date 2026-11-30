"use client"

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useMemo, useState } from "react"
import { signOut, useSession } from "next-auth/react"
import { cn } from "@/lib/utils"
import {
  NavGroup,
  NavLink,
  defaultWorkingLinkHrefs,
  navLinkPath,
  resolveMenuAlias,
  studioLinkGroups,
  studioLinkHrefs,
  studioMenuFooterLinks,
  studioMenuGroups,
} from "@/components/layout/nav-config"
import { prefetchDashboardApi } from "@/components/dashboard-api-cache"
import { StudioLogo } from "@/components/layout/studio-logo"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  LayoutDashboard,
  ClipboardList,
  Building2,
  Calendar,
  Settings,
  LogOut,
  UserCircle,
  ChevronDown,
  ChevronLeft,
  ChevronsUpDown,
  BarChart3,
  Inbox,
  PlayCircle,
  Instagram,
  FileText,
  Lock,
  MessageSquare,
  Trophy,
  Headphones,
  Target,
  Video,
  Menu,
  X,
} from "lucide-react"

type SidebarMode = "full" | "working"
export type ModuleAccess = {
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  inboxEnabled: boolean
  teacherReportsEnabled: boolean
  classFlowsEnabled: boolean
  reportsEnabled: boolean
  marketingEnabled: boolean
  communityEnabled: boolean
  storeEnabled: boolean
  leaderboardsEnabled: boolean
  vaultEnabled: boolean
  socialEnabled: boolean
  formsEnabled: boolean
  taskTrackerEnabled: boolean
  /** Commerce > Accounting: on only for studios with the Accounting switch (owners only). */
  accountingEnabled?: boolean
  /** The owner's new grouped menu (the "New menu and home page" switch). Off = today's menu. */
  simpleMenuEnabled?: boolean
  /** Marketing > Ads: on only for studios with the Ads switch (owners only). */
  adsEnabled?: boolean
  /** "Events & pop-ups" in the new menu: on only where the Classes page has that tab. */
  eventsTabEnabled?: boolean
  isTeacherEmployee: boolean
  canAccessTeacherInvoices: boolean
  studioName?: string | null
  studioLogoUrl?: string | null
  studioLogoScale?: number
  currentUserFirstName?: string | null
  currentUserLastName?: string | null
  currentUserEmail?: string | null
  currentUserDisplayName?: string | null
  isDemoSession?: boolean
}

const SIDEBAR_COLLAPSED_KEY = "sidebar-collapsed-v1"
const SIDEBAR_MODE_KEY = "sidebar-mode-v1"
const SIDEBAR_WORKING_LINKS_KEY = "sidebar-working-links-v1"
// v2: groups now start folded, so choices remembered under the old "all open" menu are not carried over.
const SIDEBAR_GROUPS_OPEN_KEY = "sidebar-menu-groups-open-v2"
const WORKING_SLOT_COUNT = 4
const ROUTE_PREFETCH_BATCH_DELAY_MS = 350
const MAX_BACKGROUND_ROUTE_PREFETCHES = 4
const DEFAULT_MODULE_ACCESS: ModuleAccess = {
  invoicesEnabled: true,
  employeesEnabled: false,
  timeOffEnabled: true,
  teacherInboxEnabled: true,
  inboxEnabled: true,
  teacherReportsEnabled: true,
  classFlowsEnabled: true,
  reportsEnabled: true,
  marketingEnabled: true,
  communityEnabled: true,
  storeEnabled: true,
  leaderboardsEnabled: true,
  vaultEnabled: true,
  socialEnabled: true,
  formsEnabled: true,
  taskTrackerEnabled: true,
  isTeacherEmployee: false,
  canAccessTeacherInvoices: true,
}

const hqLinks: NavLink[] = [
  { href: "/hq", label: "Dashboard", icon: LayoutDashboard },
  { href: "/hq/studios", label: "Studios", icon: Building2 },
  { href: "/hq/inbox", label: "Studio Comms", icon: Inbox },
  { href: "/hq/sales", label: "Sales CRM", icon: Target },
  { href: "/hq/website-copy", label: "Website Copy", icon: FileText },
  { href: "/hq/training", label: "Training Hub", icon: Video },
  { href: "/hq/support", label: "Support Inbox", icon: Headphones },
  { href: "/hq/task-tracker", label: "Task Tracker", icon: ClipboardList },
  { href: "/hq/leaderboards", label: "Leaderboards", icon: Trophy },
  { href: "/hq/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/hq/settings", label: "Settings", icon: Settings },
]

const teacherLinks: NavLink[] = [
  { href: "/teacher", label: "Dashboard", icon: LayoutDashboard },
  { href: "/teacher/schedule", label: "My Schedule", icon: Calendar },
  { href: "/teacher/class-flows", label: "Class Flows", icon: PlayCircle },
  { href: "/teacher/clients", label: "Clients", icon: UserCircle },
  { href: "/teacher/invoices", label: "Invoices", icon: FileText },
  { href: "/teacher/time-off", label: "Time Off", icon: Calendar },
  { href: "/teacher/vault", label: "The Vault", icon: Lock },
  { href: "/teacher/inbox", label: "Inbox", icon: Inbox },
  { href: "/teacher/community", label: "Community", icon: MessageSquare },
  { href: "/teacher/social", label: "Social Media", icon: Instagram },
  { href: "/teacher/leaderboards", label: "Leaderboards", icon: Trophy },
  { href: "/teacher/settings", label: "Settings", icon: Settings },
]

const salesAgentLinks: NavLink[] = [
  { href: "/sales", label: "Dashboard", icon: LayoutDashboard },
  { href: "/sales/leads", label: "My Leads", icon: Target },
  { href: "/sales/demos", label: "Demo Requests", icon: Video },
  { href: "/sales/calendar", label: "Calendar", icon: Calendar },
  { href: "/sales/settings", label: "Settings", icon: Settings },
]

function normalizeWorkingLinks(hrefs: string[], availableHrefs: string[] = studioLinkHrefs): string[] {
  const validSet = new Set(availableHrefs)
  const deduped: string[] = []

  for (const href of hrefs) {
    if (validSet.has(href) && !deduped.includes(href)) {
      deduped.push(href)
    }
  }

  for (const href of defaultWorkingLinkHrefs) {
    if (validSet.has(href) && !deduped.includes(href)) {
      deduped.push(href)
    }
  }

  for (const href of availableHrefs) {
    if (!deduped.includes(href)) {
      deduped.push(href)
    }
  }

  return deduped.slice(0, WORKING_SLOT_COUNT)
}

function filterStudioLinkGroupsByModules(groups: NavGroup[], moduleAccess: ModuleAccess): NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      links: group.links.filter((link) => {
        // New menu only: a link straight to a tab of Marketing follows Marketing's own switch.
        if (link.href.startsWith("/studio/marketing?")) return moduleAccess.marketingEnabled
        // Offers grew out of Marketing and still follows its switch.
        if (link.href === "/studio/offers") return moduleAccess.marketingEnabled
        if (link.href === "/studio/marketing/ads") return moduleAccess.adsEnabled === true && moduleAccess.marketingEnabled
        if (link.href === "/studio/invoices") return moduleAccess.invoicesEnabled
        if (link.href === "/studio/employees") return moduleAccess.employeesEnabled
        if (link.href === "/studio/employees/time-off") return moduleAccess.timeOffEnabled
        if (link.href === "/studio/inbox") return moduleAccess.inboxEnabled
        if (link.href === "/studio/reports") return moduleAccess.reportsEnabled
        if (link.href === "/studio/class-flows") return moduleAccess.classFlowsEnabled
        if (link.href === "/studio/marketing") return moduleAccess.marketingEnabled
        if (link.href === "/studio/community") return moduleAccess.communityEnabled
        if (link.href === "/studio/store") return moduleAccess.storeEnabled
        if (link.href === "/studio/leaderboards") return moduleAccess.leaderboardsEnabled
        if (link.href === "/studio/vault") return moduleAccess.vaultEnabled
        if (link.href === "/studio/task-tracker") return moduleAccess.taskTrackerEnabled
        if (link.href === "/studio/accounting") return moduleAccess.accountingEnabled === true
        return true
      })
      // "Classes" reads "Classes & events" where the Classes page also lists events and pop-ups.
      .map((link) =>
        link.labelWithEvents && moduleAccess.eventsTabEnabled === true ? { ...link, label: link.labelWithEvents } : link
      ),
    }))
    .filter((group) => group.links.length > 0)
}

function filterTeacherLinksByModules(links: NavLink[], moduleAccess: ModuleAccess): NavLink[] {
  return links.filter((link) => {
    if (link.href === "/teacher/invoices") return moduleAccess.canAccessTeacherInvoices
    if (link.href === "/teacher/time-off") return moduleAccess.timeOffEnabled
    if (link.href === "/teacher/inbox") return moduleAccess.teacherInboxEnabled
    if (link.href === "/teacher/class-flows") return moduleAccess.classFlowsEnabled
    if (link.href === "/teacher/community") return moduleAccess.communityEnabled
    if (link.href === "/teacher/social") return moduleAccess.socialEnabled
    if (link.href === "/teacher/leaderboards") return moduleAccess.leaderboardsEnabled
    if (link.href === "/teacher/vault") return moduleAccess.vaultEnabled
    return true
  })
}

function isRouteMatch(pathname: string, href: string): boolean {
  if (pathname === href) return true
  if (href === "/studio" || href === "/hq" || href === "/teacher" || href === "/sales") {
    return false
  }
  return pathname.startsWith(`${href}/`)
}

/**
 * How well a menu link fits the page being shown: 0 = not this page, higher = closer fit.
 * A link to a tab ("/studio/marketing?tab=offers") only fits while that tab is in the address,
 * and then beats the plain link to the same page.
 */
function linkMatchScore(pathname: string, search: string, href: string): number {
  const path = navLinkPath(href)
  if (!isRouteMatch(pathname, path)) return 0
  if (path === href) return path.length
  if (pathname !== path) return 0
  const wanted = new URLSearchParams(href.slice(path.length + 1))
  const current = new URLSearchParams(search)
  for (const [key, value] of wanted) {
    if (current.get(key) !== value) return 0
  }
  return path.length + 1000
}

/** Tells the sidebar what follows the "?" in the address, without making whole pages wait on it. */
function SearchWatcher({ onChange }: { onChange: (search: string) => void }) {
  const search = useSearchParams().toString()
  useEffect(() => {
    onChange(search)
  }, [onChange, search])
  return null
}

function currentWeekScheduleUrls() {
  const today = new Date()
  const start = new Date(today)
  start.setDate(today.getDate() - today.getDay())
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  end.setHours(23, 59, 59, 999)
  const startParam = encodeURIComponent(start.toISOString())
  const endParam = encodeURIComponent(end.toISOString())
  return [
    `/api/studio/schedule?start=${startParam}&end=${endParam}`,
    `/api/studio/blocked-times?start=${startParam}&end=${endParam}`,
    "/api/studio/class-swaps?status=PENDING",
    "/api/studio/locations",
    "/api/studio/teachers",
    "/api/studio/class-types",
  ]
}

function apiPrefetchUrlsForHref(href: string) {
  switch (navLinkPath(href)) {
    case "/studio/schedule":
      return currentWeekScheduleUrls()
    case "/studio/clients":
      return ["/api/studio/clients"]
    case "/studio/inbox":
      return ["/api/studio/messages", "/api/studio/clients", "/api/social-media/messages"]
    case "/studio/reports":
      return ["/api/studio/reports?days=30"]
    case "/studio/marketing":
      // The Marketing page always reads its lists and counts fresh (never from this cache), so
      // warming them on hover only made the server count every group twice.
      return []
    case "/studio/locations":
      return ["/api/studio/locations"]
    case "/studio/classes":
      return ["/api/studio/class-types", "/api/studio/settings"]
    case "/studio/class-flows":
      return ["/api/studio/class-flows/admin", "/api/class-flows/training-requests", "/api/studio/teachers"]
    case "/studio/vault":
      return ["/api/vault/courses", "/api/vault/enrollments", "/api/vault/affiliates", "/api/vault/subscription"]
    case "/studio/leaderboards":
      return ["/api/leaderboards?type=STUDIO", "/api/leaderboards?type=TEACHER"]
    case "/studio/settings":
      return ["/api/studio/settings"]
    case "/studio/employees":
      return ["/api/studio/module-access", "/api/time-off/requests", "/api/studio/teachers"]
    default:
      return []
  }
}

function scheduleIdleWork(callback: () => void) {
  if (typeof window === "undefined") return () => {}
  if ("requestIdleCallback" in window) {
    const idleId = window.requestIdleCallback(callback, { timeout: 2500 })
    return () => window.cancelIdleCallback(idleId)
  }
  const timeoutId = globalThis.setTimeout(callback, 500)
  return () => globalThis.clearTimeout(timeoutId)
}

export function Sidebar({ initialModuleAccess, previewPath }: { initialModuleAccess?: ModuleAccess; previewPath?: string }) {
  const currentPathname = usePathname()
  const pathname = previewPath ?? currentPathname
  const router = useRouter()
  const { data: session } = useSession()
  const inferredRole = pathname.startsWith("/studio")
    ? "OWNER"
    : pathname.startsWith("/teacher")
      ? "TEACHER"
      : pathname.startsWith("/hq")
      ? "HQ_ADMIN"
        : pathname.startsWith("/sales")
          ? "SALES_AGENT"
          : session?.user?.role
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("full")
  const [workingLinkHrefs, setWorkingLinkHrefs] = useState<string[]>(defaultWorkingLinkHrefs)
  const [showExtras, setShowExtras] = useState(false)
  const [showWorkingCustomize, setShowWorkingCustomize] = useState(false)
  const [isMobileOpen, setIsMobileOpen] = useState(false)
  const [moduleAccess, setModuleAccess] = useState<ModuleAccess>(initialModuleAccess ?? DEFAULT_MODULE_ACCESS)
  const [moduleAccessLoaded, setModuleAccessLoaded] = useState(Boolean(initialModuleAccess))
  const [search, setSearch] = useState("")
  const [groupsOpen, setGroupsOpen] = useState<Record<string, boolean>>({})
  // The group holding the page on screen, folded by hand for now (not remembered).
  const [foldedCurrentGroup, setFoldedCurrentGroup] = useState<string | null>(null)
  const role = previewPath ? "OWNER" : moduleAccess.isDemoSession ? "OWNER" : inferredRole
  // The new grouped menu: owners of studios with the switch on. Everyone else keeps today's menu.
  const useNewMenu = role === "OWNER" && moduleAccess.simpleMenuEnabled === true

  const filteredStudioGroups = useMemo(
    () => filterStudioLinkGroupsByModules(useNewMenu ? studioMenuGroups : studioLinkGroups, moduleAccess),
    [moduleAccess, useNewMenu]
  )
  const footerLinks = useMemo(
    () =>
      useNewMenu
        ? filterStudioLinkGroupsByModules([{ title: "Footer", links: studioMenuFooterLinks }], moduleAccess).flatMap(
            (group) => group.links
          )
        : [],
    [moduleAccess, useNewMenu]
  )
  const filteredStudioLinks = useMemo(
    () => [...filteredStudioGroups.flatMap((group) => group.links), ...footerLinks],
    [filteredStudioGroups, footerLinks]
  )
  const filteredStudioHrefList = useMemo(() => filteredStudioLinks.map((link) => link.href), [filteredStudioLinks])
  const filteredTeacherLinks = useMemo(
    () => filterTeacherLinksByModules(teacherLinks, moduleAccess),
    [moduleAccess]
  )

  let links = filteredStudioLinks
  let linkGroups: NavGroup[] = filteredStudioGroups
  let title = session?.user?.studioName || "Studio"
  let subtitle = "Studio Portal"
  const isStudioOwner = role === "OWNER"

  if (role === "HQ_ADMIN") {
    links = hqLinks
    linkGroups = [{ title: "Navigation", links: hqLinks }]
    title = "CURRENT HQ"
    subtitle = "Admin Portal"
  } else if (role === "SALES_AGENT") {
    links = salesAgentLinks
    linkGroups = [{ title: "Navigation", links: salesAgentLinks }]
    title = "CURRENT"
    subtitle = "Sales Portal"
  } else if (role === "TEACHER") {
    links = filteredTeacherLinks
    linkGroups = [{ title: "Navigation", links: filteredTeacherLinks }]
    title = session?.user?.studioName || "Studio"
    subtitle = "Teacher Portal"
  }

  const studioLinksByHref = useMemo(() => new Map(filteredStudioLinks.map((link) => [link.href, link])), [filteredStudioLinks])

  const workingPrimaryLinks = useMemo<NavLink[]>(
    () =>
      workingLinkHrefs
        .map((href) => {
          const link = studioLinksByHref.get(href)
          if (!link) return null
          return link
        })
        .filter((link): link is NavLink => link !== null),
    [studioLinksByHref, workingLinkHrefs]
  )

  const workingSet = useMemo(() => new Set(workingLinkHrefs), [workingLinkHrefs])
  const extrasLinks = useMemo(() => filteredStudioLinks.filter((link) => !workingSet.has(link.href)), [filteredStudioLinks, workingSet])

  // The new menu has no Full / Working switch: its groups fold away instead.
  const showWorkingView = isStudioOwner && !useNewMenu && sidebarMode === "working"
  const activeGroups: NavGroup[] = showWorkingView ? [{ title: "Working View", links: workingPrimaryLinks }] : linkGroups

  useEffect(() => {
    if (!initialModuleAccess) return
    setModuleAccess(initialModuleAccess)
    setModuleAccessLoaded(true)
  }, [initialModuleAccess])

  useEffect(() => {
    if (role !== "OWNER" && role !== "TEACHER") return
    if (initialModuleAccess) return

    let active = true

    const loadModuleAccess = async () => {
      try {
        const res = await fetch("/api/studio/module-access")
        if (!res.ok) return
        const data = await res.json()
        if (!active) return
        setModuleAccess({
          invoicesEnabled: data?.invoicesEnabled !== false,
          employeesEnabled: data?.employeesEnabled === true,
          timeOffEnabled: data?.timeOffEnabled !== false,
          teacherInboxEnabled: data?.teacherInboxEnabled !== false,
          inboxEnabled: data?.inboxEnabled !== false,
          teacherReportsEnabled: data?.teacherReportsEnabled !== false,
          classFlowsEnabled: data?.classFlowsEnabled !== false,
          reportsEnabled: data?.reportsEnabled !== false,
          marketingEnabled: data?.marketingEnabled !== false,
          communityEnabled: data?.communityEnabled !== false,
          storeEnabled: data?.storeEnabled !== false,
          leaderboardsEnabled: data?.leaderboardsEnabled !== false,
          vaultEnabled: data?.vaultEnabled !== false,
          socialEnabled: data?.socialEnabled !== false,
          formsEnabled: data?.formsEnabled !== false,
          taskTrackerEnabled: data?.taskTrackerEnabled !== false,
          accountingEnabled: data?.accountingEnabled === true,
          simpleMenuEnabled: data?.simpleMenuEnabled === true,
          adsEnabled: data?.adsEnabled === true,
          eventsTabEnabled: data?.eventsTabEnabled === true,
          isTeacherEmployee: data?.isTeacherEmployee === true,
          canAccessTeacherInvoices:
            typeof data?.canAccessTeacherInvoices === "boolean"
              ? data.canAccessTeacherInvoices
              : data?.invoicesEnabled !== false,
          studioName: typeof data?.studioName === "string" ? data.studioName : null,
          studioLogoUrl: typeof data?.studioLogoUrl === "string" ? data.studioLogoUrl : null,
          studioLogoScale:
            typeof data?.studioLogoScale === "number" && Number.isFinite(data.studioLogoScale)
              ? data.studioLogoScale
              : 100,
          currentUserFirstName: typeof data?.currentUserFirstName === "string" ? data.currentUserFirstName : null,
          currentUserLastName: typeof data?.currentUserLastName === "string" ? data.currentUserLastName : null,
          currentUserEmail: typeof data?.currentUserEmail === "string" ? data.currentUserEmail : null,
          currentUserDisplayName:
            typeof data?.currentUserDisplayName === "string" ? data.currentUserDisplayName : null,
          isDemoSession: data?.isDemoSession === true,
        })
      } catch {
        // Keep defaults if module fetch fails.
      } finally {
        if (active) {
          setModuleAccessLoaded(true)
        }
      }
    }

    loadModuleAccess()
    return () => {
      active = false
    }
  }, [initialModuleAccess, role])

  useEffect(() => {
    if (previewPath) return
    try {
      const savedCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
      const savedMode = localStorage.getItem(SIDEBAR_MODE_KEY)
      const savedWorkingLinks = localStorage.getItem(SIDEBAR_WORKING_LINKS_KEY)

      if (savedCollapsed === "true") {
        setIsCollapsed(true)
      }

      if (savedMode === "working" || savedMode === "full") {
        setSidebarMode(savedMode)
      }

      const savedGroupsOpen = localStorage.getItem(SIDEBAR_GROUPS_OPEN_KEY)
      if (savedGroupsOpen) {
        const parsedGroups = JSON.parse(savedGroupsOpen)
        if (parsedGroups && typeof parsedGroups === "object" && !Array.isArray(parsedGroups)) {
          setGroupsOpen(
            Object.fromEntries(
              Object.entries(parsedGroups).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean")
            )
          )
        }
      }

      if (savedWorkingLinks) {
        const parsed = JSON.parse(savedWorkingLinks)
        if (Array.isArray(parsed)) {
          setWorkingLinkHrefs(normalizeWorkingLinks(parsed, filteredStudioHrefList))
        }
      }
    } catch {
      setWorkingLinkHrefs(normalizeWorkingLinks(defaultWorkingLinkHrefs, filteredStudioHrefList))
    }
  }, [])

  useEffect(() => {
    if (!isStudioOwner || !moduleAccessLoaded) return
    setWorkingLinkHrefs((prev) => normalizeWorkingLinks(prev, filteredStudioHrefList))
  }, [filteredStudioHrefList, isStudioOwner, moduleAccessLoaded])

  // Keep only the most likely routes warm; broad API warming can compete with the active page.
  useEffect(() => {
    if (previewPath) return
    const prefetchCandidates = new Set<string>()
    const primaryHref = showWorkingView ? workingPrimaryLinks[0]?.href : links[0]?.href

    if (primaryHref) {
      prefetchCandidates.add(primaryHref)
    }

    if (showWorkingView) {
      workingPrimaryLinks.forEach((link) => prefetchCandidates.add(link.href))
    } else {
      links.slice(0, 3).forEach((link) => prefetchCandidates.add(link.href))
    }

    prefetchCandidates.forEach((href) => router.prefetch(href))
    if (primaryHref) {
      prefetchDashboardApi(apiPrefetchUrlsForHref(primaryHref))
    }
  }, [links, router, showWorkingView, workingPrimaryLinks, previewPath])

  // Then warm a small number of route bundles quietly. API data warms on hover/focus/click.
  useEffect(() => {
    if (!moduleAccessLoaded || previewPath) return
    const hrefs = links
      .map((link) => link.href)
      .filter((href) => href !== pathname)
      .slice(0, MAX_BACKGROUND_ROUTE_PREFETCHES)
    const timeouts: Array<ReturnType<typeof setTimeout>> = []
    let cancelled = false

    const cancelIdle = scheduleIdleWork(() => {
      hrefs.forEach((href, index) => {
        const timeout = setTimeout(() => {
          if (cancelled) return
          router.prefetch(href)
        }, index * ROUTE_PREFETCH_BATCH_DELAY_MS)
        timeouts.push(timeout)
      })
    })

    return () => {
      cancelled = true
      cancelIdle()
      timeouts.forEach((timeout) => clearTimeout(timeout))
    }
  }, [links, moduleAccessLoaded, pathname, router, previewPath])

  useEffect(() => {
    if (previewPath) return
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed))
  }, [isCollapsed, previewPath])

  useEffect(() => {
    if (previewPath) return
    localStorage.setItem(SIDEBAR_MODE_KEY, sidebarMode)
  }, [sidebarMode, previewPath])

  useEffect(() => {
    if (previewPath) return
    localStorage.setItem(SIDEBAR_WORKING_LINKS_KEY, JSON.stringify(workingLinkHrefs))
  }, [workingLinkHrefs, previewPath])

  useEffect(() => {
    if (sidebarMode === "full") {
      setShowExtras(false)
      setShowWorkingCustomize(false)
    }
  }, [sidebarMode, previewPath])

  useEffect(() => {
    setIsMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!isMobileOpen) {
      return
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [isMobileOpen])

  const handleWorkingSlotChange = (index: number, nextHref: string) => {
    setWorkingLinkHrefs((prev) => {
      const next = [...prev]
      const duplicateIndex = next.findIndex((href, i) => href === nextHref && i !== index)

      if (duplicateIndex !== -1) {
        ;[next[index], next[duplicateIndex]] = [next[duplicateIndex], next[index]]
      } else {
        next[index] = nextHref
      }

      return normalizeWorkingLinks(next, filteredStudioHrefList)
    })
  }

  const isCompact = isCollapsed && !isMobileOpen
  const activeHref = useMemo(() => {
    let best: string | null = null
    let bestScore = 0
    // New menu: a page that lives under Settings by address highlights the link it belongs to.
    // Today's menu has no Offers link, so the Offers section lights up Marketing, where it came from.
    const classicPathname = pathname === "/studio/offers" || pathname.startsWith("/studio/offers/") ? "/studio/marketing" : pathname
    const menuPathname = useNewMenu ? resolveMenuAlias(pathname) : classicPathname
    for (const link of links) {
      const score = linkMatchScore(menuPathname, search, link.href)
      if (score > bestScore) {
        best = link.href
        bestScore = score
      }
    }
    return best
  }, [links, pathname, search, useNewMenu])

  // New menu: groups start folded under their headings, so the menu is short and neat when someone
  // arrives. Only the group holding the page on screen is open. A group someone opens (or folds
  // again) is remembered for them. Nothing here reads the browser's memory while the page is
  // first drawn, so the server and the browser always draw the same menu.
  const holdsCurrentPage = (group: NavGroup) => Boolean(activeHref) && group.links.some((link) => link.href === activeHref)

  const isGroupOpen = (group: NavGroup) => {
    if (holdsCurrentPage(group)) return foldedCurrentGroup !== group.title
    return groupsOpen[group.title] ?? false
  }

  // Moving to another page opens that page's group again, even if it was folded by hand earlier.
  useEffect(() => {
    setFoldedCurrentGroup(null)
  }, [activeHref])

  const toggleGroup = (group: NavGroup) => {
    if (holdsCurrentPage(group)) {
      setFoldedCurrentGroup((prev) => (prev === group.title ? null : group.title))
      return
    }
    setGroupsOpen((prev) => {
      const next = { ...prev, [group.title]: !(prev[group.title] ?? false) }
      if (!previewPath) {
        try {
          localStorage.setItem(SIDEBAR_GROUPS_OPEN_KEY, JSON.stringify(next))
        } catch {
          // Private browsing: the choice just lasts until the page is reloaded.
        }
      }
      return next
    })
  }
  const headerTitle =
    role === "OWNER" || role === "TEACHER" ? moduleAccess.studioName || title : title
  const headerLogoUrl = role === "OWNER" || role === "TEACHER" ? moduleAccess.studioLogoUrl || null : null
  const headerLogoHeight = Math.round(28 + (((moduleAccess.studioLogoScale ?? 100) - 50) / 150) * 40)
  // New look with a logo and the menu open: the logo has its own line, in line with the menu's
  // left edge, and the fold-away button sits in the corner.
  const logoOnOwnLine = Boolean(headerLogoUrl) && useNewMenu && !isCompact
  const sidebarFirstName = moduleAccess.currentUserFirstName ?? session?.user?.firstName ?? ""
  const sidebarLastName = moduleAccess.currentUserLastName ?? session?.user?.lastName ?? ""
  const sidebarEmail =
    moduleAccess.currentUserEmail ??
    (moduleAccess.isDemoSession ? "demo@thecurrent.app" : session?.user?.email ?? "")
  const sidebarDisplayName =
    moduleAccess.currentUserDisplayName ||
    (moduleAccess.isDemoSession ? "Demo" : "") ||
    `${sidebarFirstName} ${sidebarLastName}`.trim() ||
    session?.user?.name ||
    "Account"
  const sidebarInitials = `${sidebarFirstName?.[0] ?? ""}${sidebarLastName?.[0] ?? ""}`.trim() || sidebarDisplayName[0] || "A"

  const handleSignOut = async () => {
    if (previewPath) return
    if (session?.user?.supportAccess) {
      await fetch("/api/support-access", {
        method: "DELETE",
        credentials: "include",
      }).catch(() => null)
    }
    await signOut({ callbackUrl: "/login" })
  }

  const renderLink = (link: NavLink) => {
    const Icon = link.icon
    const isActive = activeHref === link.href

    return (
      <Link
        key={link.href}
        href={previewPath ? "#" : link.href}
        prefetch={previewPath ? false : undefined}
        onClick={
          previewPath
            ? (event) => { event.preventDefault(); setIsMobileOpen(false) }
            : (event) => {
                // Two menu links can open the same page on different tabs (Marketing, and Offers &
                // codes inside it). The page only reads its tab when it loads, so moving between
                // them is a full page load; every other link behaves exactly as before.
                if (!useNewMenu || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                const sharesPage = links.some(
                  (other) => other.href !== link.href && navLinkPath(other.href) === navLinkPath(link.href)
                )
                if (sharesPage && pathname === navLinkPath(link.href)) {
                  event.preventDefault()
                  window.location.assign(link.href)
                }
              }
        }
        title={isCompact ? link.label : undefined}
        aria-label={isCompact ? link.label : undefined}
        aria-current={isActive ? "page" : undefined}
        onMouseEnter={() => {
          if (previewPath) return
          router.prefetch(link.href)
          prefetchDashboardApi(apiPrefetchUrlsForHref(link.href))
        }}
        onMouseDown={() => {
          if (previewPath) return
          router.prefetch(link.href)
          prefetchDashboardApi(apiPrefetchUrlsForHref(link.href))
        }}
        onFocus={() => {
          if (previewPath) return
          router.prefetch(link.href)
          prefetchDashboardApi(apiPrefetchUrlsForHref(link.href))
        }}
        className={cn(
          "rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isCompact
            ? "flex items-center justify-center px-2 py-2.5"
            : "flex items-center gap-3 px-3 py-2.5",
          isActive ? "bg-violet-50 text-violet-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900",
          // New menu: the item under the pointer grows a little, like the Mac dock (globals.css).
          useNewMenu && "dash-dock-item"
        )}
      >
        <Icon className={cn("h-5 w-5 shrink-0", isActive ? "text-violet-600" : "text-gray-400")} />
        {!isCompact && <span className="min-w-0 truncate">{link.label}</span>}
      </Link>
    )
  }

  return (
    <>
      {useNewMenu && !previewPath ? (
        <Suspense fallback={null}>
          <SearchWatcher onChange={setSearch} />
        </Suspense>
      ) : null}
      {/* Top bar on phones and tablets (hidden from lg up). It is part of the page flow, not
          floating, so page content and sticky toolbars start below it instead of sliding under. */}
      <header
        className="shrink-0 border-b border-gray-200 bg-white lg:hidden"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="flex h-14 items-center gap-1 px-2">
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            aria-label="Open menu"
            aria-expanded={isMobileOpen}
            aria-controls="dash-sidebar"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 flex-1 items-center">
            {headerLogoUrl ? (
              <img
                src={headerLogoUrl}
                alt={`${headerTitle} logo`}
                className="block max-h-8 max-w-[11rem] object-contain"
              />
            ) : (
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold leading-tight text-gray-900">{headerTitle}</p>
                <p className="truncate text-xs leading-tight text-gray-500">{subtitle}</p>
              </div>
            )}
          </div>
        </div>
      </header>

      {isMobileOpen && (
        <button
          type="button"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-[72] bg-gray-900/35 lg:hidden"
        />
      )}

      {/* A div, not an aside: a global rule restyles "aside.bg-white" for HQ and sales. */}
      <div
        id="dash-sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-[73] flex h-[100dvh] w-[min(21rem,88vw)] flex-col border-r border-gray-100 bg-white shadow-xl transition-[transform,visibility] duration-200 lg:visible lg:relative lg:z-[70] lg:h-full lg:shrink-0 lg:translate-x-0 lg:shadow-none",
          // Closed on phones: also invisible, so its links are not reachable by keyboard behind the page.
          isMobileOpen ? "visible translate-x-0" : "invisible -translate-x-full",
          isCollapsed ? "lg:w-[76px]" : "lg:w-64"
        )}
      >
      {/* Header */}
      <div
        className={cn(
          "flex items-center justify-between",
          isCompact ? "p-3" : "p-4",
          // New look with a logo: the logo sits on its own line, at the left like the menu under it.
          logoOnOwnLine && "relative border-b border-gray-100 py-4"
        )}
      >
        <div className={cn("min-w-0 flex-1", isCompact && "hidden")}>
          {headerLogoUrl && useNewMenu ? (
            // New look: sized to the picture itself and lined up with the menu's icons. The padding
            // on the right keeps a wide logo clear of the fold-away button.
            <StudioLogo src={headerLogoUrl} alt={`${headerTitle} logo`} maxHeight={Math.min(headerLogoHeight, 56)} className="pl-2 pr-8" />
          ) : headerLogoUrl ? (
            <div className="min-w-0">
              <img
                src={headerLogoUrl}
                alt={`${headerTitle} logo`}
                className="block max-w-full object-contain"
                style={{ height: `${headerLogoHeight}px`, width: "auto" }}
              />
            </div>
          ) : (
            <>
              <h1 className="font-semibold tracking-[0.01em] text-gray-900">{headerTitle}</h1>
              <p className="text-xs text-gray-500">{subtitle}</p>
            </>
          )}
        </div>
        {isCompact && headerLogoUrl && (
          <img
            src={headerLogoUrl}
            alt={`${headerTitle} logo`}
            className="block max-w-full object-contain"
            style={{ height: `${Math.min(headerLogoHeight, 44)}px`, width: "auto" }}
          />
        )}
        {/* With a logo on its own line the fold-away arrow sits level with the middle of the logo, not in the top corner. */}
        <div className={cn("flex items-center gap-1", logoOnOwnLine && "absolute right-2 top-1/2 -translate-y-1/2")}>
          <button
            type="button"
            onClick={() => setIsMobileOpen(false)}
            className="rounded p-1 hover:bg-gray-100 lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-4 w-4 text-gray-500" />
          </button>
          <button
            type="button"
            onClick={() => setIsCollapsed((prev) => !prev)}
            className="hidden rounded p-1 hover:bg-gray-100 lg:inline-flex"
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!isCollapsed}
          >
            <ChevronLeft className={cn("h-4 w-4 text-gray-400 transition-transform", isCollapsed && "rotate-180")} />
          </button>
        </div>
      </div>

      {/* Studio Mode Controls */}
      {isStudioOwner && !useNewMenu && !isCompact && (
        <div className="border-b border-gray-100 px-3 pb-3 space-y-2">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
            <button
              type="button"
              onClick={() => setSidebarMode("full")}
              aria-pressed={sidebarMode === "full"}
              className={cn(
                "rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
                sidebarMode === "full" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
              )}
            >
              Full View
            </button>
            <button
              type="button"
              onClick={() => setSidebarMode("working")}
              aria-pressed={sidebarMode === "working"}
              className={cn(
                "rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
                sidebarMode === "working" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
              )}
            >
              Working View
            </button>
          </div>

          {sidebarMode === "working" && (
            <button
              type="button"
              onClick={() => setShowWorkingCustomize((prev) => !prev)}
              aria-expanded={showWorkingCustomize}
              className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
            >
              {showWorkingCustomize ? "Hide Customization" : "Customize Quick Items"}
            </button>
          )}

          {sidebarMode === "working" && showWorkingCustomize && (
            <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-2">
              <p className="px-1 text-[11px] font-medium text-gray-500">Choose 4 quick items</p>
              {workingLinkHrefs.map((href, index) => (
                <div key={`${href}-${index}`} className="px-1">
                  <label htmlFor={`sidebar-quick-item-${index}`} className="mb-1 block text-[10px] uppercase tracking-wide text-gray-400">Slot {index + 1}</label>
                  <select
                    id={`sidebar-quick-item-${index}`}
                    value={href}
                    onChange={(event) => handleWorkingSlotChange(index, event.target.value)}
                    className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-700"
                  >
                    {filteredStudioLinks.map((link) => (
                      <option key={link.href} value={link.href}>
                        {link.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <nav aria-label="Main" className={cn("sidebar-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2", useNewMenu ? "space-y-3" : "space-y-4")}>
        {useNewMenu
          ? activeGroups.map((group, groupIndex) => {
              const open = isGroupOpen(group)
              const groupId = `dash-menu-group-${groupIndex}`
              return (
                <div key={group.title} className={cn("space-y-1", isCompact && groupIndex > 0 && "border-t border-gray-100 pt-3")}>
                  {!isCompact && (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group)}
                      aria-expanded={open}
                      aria-controls={groupId}
                      className="flex w-full items-center gap-1.5 rounded-md px-3 py-1 text-left transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-gray-500">{group.title}</span>
                        {group.hint ? <span className="block truncate text-[11px] leading-tight text-gray-400">{group.hint}</span> : null}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn("h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform", !open && "-rotate-90")}
                      />
                    </button>
                  )}
                  {/* Opens and folds smoothly (the row grows from nothing); a folded group is hidden
                      from the keyboard and screen readers too. The small side room keeps the focus
                      ring and the hover effect from being cut off. */}
                  <div
                    id={groupId}
                    className={cn(
                      "grid transition-[grid-template-rows,visibility] duration-200 ease-out motion-reduce:transition-none",
                      open || isCompact ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]"
                    )}
                  >
                    <div className="-mx-1 -my-0.5 min-h-0 space-y-1 overflow-hidden px-1 py-0.5">
                      {group.links.map(renderLink)}
                    </div>
                  </div>
                </div>
              )
            })
          : activeGroups.map((group) => (
          <div key={group.title} className="space-y-1">
            {!isCompact && activeGroups.length > 1 && (
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
                {group.title}
              </p>
            )}
            {group.links.map(renderLink)}
          </div>
        ))}

        {showWorkingView && extrasLinks.length > 0 && (
          <div className="space-y-1">
            {!isCompact && (
              <button
                type="button"
                onClick={() => setShowExtras((prev) => !prev)}
                aria-expanded={showExtras}
                className="w-full rounded-lg px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-gray-400 hover:bg-gray-50"
              >
                {showExtras ? "Hide Extras" : "Show Extras"}
              </button>
            )}
            {(showExtras || isCompact) && extrasLinks.map(renderLink)}
          </div>
        )}
      </nav>

      {/* New menu: nothing is pinned at the foot but your own name. Click it for Settings, the
          Task tracker and Sign out. */}
      {useNewMenu ? (
        <div className={cn("flex-shrink-0 border-t border-gray-100", isCompact ? "p-2" : "p-3")}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`${sidebarDisplayName}: settings, task tracker and sign out`}
                title={isCompact ? sidebarDisplayName : undefined}
                className={cn(
                  "flex w-full items-center rounded-lg text-left transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-gray-100",
                  isCompact ? "justify-center p-1.5" : "gap-3 px-3 py-2",
                  footerLinks.some((link) => link.href === activeHref) && "bg-violet-50"
                )}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-medium text-violet-700">
                  {sidebarInitials}
                </span>
                {!isCompact && (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gray-900">{sidebarDisplayName}</span>
                      <span className="block truncate text-xs text-gray-500">{sidebarEmail}</span>
                    </span>
                    <ChevronsUpDown className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" sideOffset={8} className="z-[90] w-60">
              <DropdownMenuLabel className="font-normal">
                <span className="block truncate text-sm font-medium text-gray-900">{sidebarDisplayName}</span>
                <span className="block truncate text-xs text-gray-500">{sidebarEmail}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {footerLinks.map((link) => {
                const Icon = link.icon
                return (
                  <DropdownMenuItem key={link.href} asChild>
                    <Link
                      href={previewPath ? "#" : link.href}
                      aria-current={activeHref === link.href ? "page" : undefined}
                      className="flex cursor-pointer items-center gap-3"
                    >
                      <Icon className="h-4 w-4 text-gray-400" />
                      {link.label}
                    </Link>
                  </DropdownMenuItem>
                )
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void handleSignOut()} className="flex cursor-pointer items-center gap-3">
                <LogOut className="h-4 w-4 text-gray-400" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
      <div className={cn("flex-shrink-0 border-t border-gray-100", isCompact ? "p-2" : "p-3")}>
        <div className={cn("flex items-center px-3 py-2", isCompact ? "justify-center" : "gap-3")}>
          <div className="w-9 h-9 rounded-full bg-violet-100 flex items-center justify-center text-sm font-medium text-violet-700">
            {sidebarInitials}
          </div>
          <div className={cn("flex-1 min-w-0", isCompact && "hidden")}>
            <p className="text-sm font-medium text-gray-900 truncate">
              {sidebarDisplayName}
            </p>
            <p className="text-xs text-gray-500 truncate">
              {sidebarEmail}
            </p>
          </div>
        </div>
        <button
          onClick={handleSignOut}
          title={isCompact ? "Sign out" : undefined}
          aria-label={isCompact ? "Sign out" : undefined}
          className={cn(
            "mt-1 w-full rounded-lg py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900",
            isCompact ? "flex items-center justify-center px-2" : "flex items-center gap-3 px-3"
          )}
        >
          <LogOut className="h-5 w-5 text-gray-400" />
          {!isCompact && "Sign out"}
        </button>
      </div>
      )}
      </div>
    </>
  )
}
