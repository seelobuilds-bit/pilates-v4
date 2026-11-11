"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { ArrowRight, LogOut, Menu, Play, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { PortalScopeProvider } from "@/components/ui/portal-scope"
import { Toaster } from "@/components/ui/toast"
import { ConfirmHost } from "@/components/ui/confirm-dialog"
import {
  defaultWorkingLinkHrefs,
  mapStudioHrefToDemo,
  studioLinkGroups,
  type NavGroup,
  type NavLink,
} from "@/components/layout/nav-config"

type SidebarMode = "full" | "working"

// Same theme as the signed-in dashboards, so the demo looks like the real product.
const DEMO_SCOPE_CLASS = "app-ui-scope studio-brand-scope dash-scope"

const SIDEBAR_MODE_KEY = "demo-sidebar-mode-v1"
const SIDEBAR_WORKING_LINKS_KEY = "demo-sidebar-working-links-v1"
const WORKING_SLOT_COUNT = 4
const defaultDemoWorkingLinkHrefs = defaultWorkingLinkHrefs.map((href) => mapStudioHrefToDemo(href))

function normalizeDemoWorkingLinks(input: string[], validLinks: NavLink[]) {
  const validSet = new Set(validLinks.map((link) => link.href))
  const deduped: string[] = []

  for (const href of input) {
    if (validSet.has(href) && !deduped.includes(href)) {
      deduped.push(href)
    }
  }

  for (const href of defaultDemoWorkingLinkHrefs) {
    if (validSet.has(href) && !deduped.includes(href)) {
      deduped.push(href)
    }
  }

  for (const href of validSet) {
    if (!deduped.includes(href)) {
      deduped.push(href)
    }
  }

  return deduped.slice(0, WORKING_SLOT_COUNT)
}

export default function DemoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const isEmbed = searchParams.get("embed") === "true"

  const [showBanner, setShowBanner] = useState(true)
  const [isMobileOpen, setIsMobileOpen] = useState(false)
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("full")
  const [showExtras, setShowExtras] = useState(false)
  const [showWorkingCustomize, setShowWorkingCustomize] = useState(false)

  const demoLinkGroups = useMemo<NavGroup[]>(
    () =>
      studioLinkGroups.map((group) => ({
        title: group.title,
        links: group.links.map((link) => ({
          ...link,
          href: mapStudioHrefToDemo(link.href),
        })),
      })),
    []
  )

  const demoLinks = useMemo(() => demoLinkGroups.flatMap((group) => group.links), [demoLinkGroups])
  const [workingLinkHrefs, setWorkingLinkHrefs] = useState<string[]>(defaultDemoWorkingLinkHrefs)
  const demoLinksByHref = useMemo(() => new Map(demoLinks.map((link) => [link.href, link])), [demoLinks])

  const workingPrimaryLinks = useMemo<NavLink[]>(
    () =>
      workingLinkHrefs
        .map((href) => demoLinksByHref.get(href) || null)
        .filter((link): link is NavLink => Boolean(link)),
    [demoLinksByHref, workingLinkHrefs]
  )

  const extrasLinks = useMemo(() => {
    const workingSet = new Set(workingLinkHrefs)
    return demoLinks.filter((link) => !workingSet.has(link.href))
  }, [demoLinks, workingLinkHrefs])

  const activeGroups: NavGroup[] =
    sidebarMode === "working" ? [{ title: "Working View", links: workingPrimaryLinks }] : demoLinkGroups

  useEffect(() => {
    try {
      const savedMode = localStorage.getItem(SIDEBAR_MODE_KEY)
      const savedWorking = localStorage.getItem(SIDEBAR_WORKING_LINKS_KEY)

      if (savedMode === "full" || savedMode === "working") {
        setSidebarMode(savedMode)
      }

      if (savedWorking) {
        const parsed = JSON.parse(savedWorking)
        if (Array.isArray(parsed)) {
          setWorkingLinkHrefs(normalizeDemoWorkingLinks(parsed, demoLinks))
        }
      }
    } catch {
      setWorkingLinkHrefs(defaultDemoWorkingLinkHrefs)
    }
  }, [demoLinks])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_MODE_KEY, sidebarMode)
  }, [sidebarMode])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WORKING_LINKS_KEY, JSON.stringify(workingLinkHrefs))
  }, [workingLinkHrefs])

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

  useEffect(() => {
    if (sidebarMode === "full") {
      setShowExtras(false)
      setShowWorkingCustomize(false)
    }
  }, [sidebarMode])

  const handleWorkingSlotChange = (index: number, nextHref: string) => {
    setWorkingLinkHrefs((previous) => {
      const next = [...previous]
      const duplicateIndex = next.findIndex((href, slotIndex) => href === nextHref && slotIndex !== index)

      if (duplicateIndex !== -1) {
        ;[next[index], next[duplicateIndex]] = [next[duplicateIndex], next[index]]
      } else {
        next[index] = nextHref
      }

      return normalizeDemoWorkingLinks(next, demoLinks)
    })
  }

  const renderLink = (link: NavLink) => {
    const Icon = link.icon
    const isActive = pathname === link.href || (link.href !== "/demo" && pathname.startsWith(link.href))

    return (
      <Link
        key={link.href}
        href={link.href}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive ? "bg-violet-50 text-violet-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
        )}
      >
        <Icon className={cn("h-5 w-5 shrink-0", isActive ? "text-violet-600" : "text-gray-400")} />
        <span className="min-w-0 truncate">{link.label}</span>
      </Link>
    )
  }

  if (isEmbed) {
    return (
      <div className="min-h-screen bg-transparent">
        {children}
      </div>
    )
  }

  return (
    <PortalScopeProvider className={DEMO_SCOPE_CLASS}>
      {/* Real 600-700 weights of DM Sans for headings (same font file as the app already loads). */}
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@600..700&display=swap"
        precedence="default"
      />
      <div className={cn(DEMO_SCOPE_CLASS, "flex h-dvh min-h-screen flex-col overflow-hidden bg-gray-50")}>
        {showBanner && (
          <div className="shrink-0 bg-gray-900 px-3 py-2 text-white sm:px-4">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate text-sm font-medium">You&apos;re viewing a live demo of CURRENT</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button asChild size="sm" className="bg-white text-gray-900 hover:bg-gray-100">
                  <Link href="/">
                    Book a Demo
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <button
                  type="button"
                  onClick={() => setShowBanner(false)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  aria-label="Dismiss banner"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Top bar on phones and tablets: part of the page flow, so content starts below it. */}
        <header className="shrink-0 border-b border-gray-200 bg-white lg:hidden">
          <div className="flex h-14 items-center gap-1 px-2">
            <button
              type="button"
              aria-label="Open menu"
              aria-expanded={isMobileOpen}
              aria-controls="demo-sidebar"
              onClick={() => setIsMobileOpen(true)}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-gray-900">CURRENT Demo</p>
              <p className="truncate text-xs leading-tight text-gray-500">Studio Portal</p>
            </div>
          </div>
        </header>

        {isMobileOpen && (
          <button
            type="button"
            aria-label="Close menu"
            tabIndex={-1}
            onClick={() => setIsMobileOpen(false)}
            className="fixed inset-0 z-[72] bg-black/40 lg:hidden"
          />
        )}

        <div className="flex min-h-0 flex-1">
          <aside
            id="demo-sidebar"
            aria-label="Sidebar"
            className={cn(
              "fixed inset-y-0 left-0 z-[73] flex h-[100dvh] w-[min(20rem,86vw)] flex-col border-r border-gray-200 bg-white shadow-xl transition-[transform,visibility] duration-200 lg:visible lg:relative lg:z-30 lg:h-full lg:w-64 lg:shrink-0 lg:translate-x-0 lg:shadow-none",
              isMobileOpen ? "visible translate-x-0" : "invisible -translate-x-full"
            )}
          >
          <div className="flex items-center justify-between p-4">
            <div>
              <p className="font-semibold text-gray-900">CURRENT Demo</p>
              <p className="text-xs text-gray-500">Studio Portal</p>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileOpen(false)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
              aria-label="Close menu"
            >
              <X className="h-5 w-5 text-gray-500" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-2 border-b border-gray-100 px-3 pb-3">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
              <button
                type="button"
                onClick={() => setSidebarMode("full")}
                aria-pressed={sidebarMode === "full"}
                className={cn(
                  "min-h-8 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                  "min-h-8 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  sidebarMode === "working" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                )}
              >
                Working View
              </button>
            </div>

            {sidebarMode === "working" && (
              <button
                type="button"
                onClick={() => setShowWorkingCustomize((previous) => !previous)}
                aria-expanded={showWorkingCustomize}
                className="min-h-8 w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                {showWorkingCustomize ? "Hide Customization" : "Customize Quick Items"}
              </button>
            )}

            {sidebarMode === "working" && showWorkingCustomize && (
              <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-2">
                <p className="px-1 text-[11px] font-medium text-gray-500">Choose 4 quick items</p>
                {workingLinkHrefs.map((href, index) => (
                  <div key={`${href}-${index}`} className="px-1">
                    <label htmlFor={`demo-quick-item-${index}`} className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-gray-500">Slot {index + 1}</label>
                    <select
                      id={`demo-quick-item-${index}`}
                      value={href}
                      onChange={(event) => handleWorkingSlotChange(index, event.target.value)}
                      className="min-h-8 w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-700"
                    >
                      {demoLinks.map((link) => (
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

          <nav aria-label="Main" className="sidebar-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-2">
            {activeGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                {activeGroups.length > 1 && (
                  <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-500">{group.title}</p>
                )}
                {group.links.map(renderLink)}
              </div>
            ))}

            {sidebarMode === "working" && extrasLinks.length > 0 && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setShowExtras((previous) => !previous)}
                  aria-expanded={showExtras}
                  className="w-full rounded-lg px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 hover:bg-gray-50"
                >
                  {showExtras ? "Hide Extras" : "Show Extras"}
                </button>
                {showExtras && extrasLinks.map(renderLink)}
              </div>
            )}
          </nav>

          <div className="border-t border-gray-100 p-3">
            <div className="flex items-center gap-3 px-3 py-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-medium text-violet-700" aria-hidden="true">
                DM
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">Demo User</p>
                <p className="truncate text-xs text-gray-500">demo@thecurrent.app</p>
              </div>
            </div>
            <Link
              href="/"
              className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="h-5 w-5 text-gray-400" aria-hidden="true" />
              Exit Demo
            </Link>
          </div>
          </aside>

          <main
            id="main-content"
            className="app-scrollbar min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-gray-50"
          >
            {children}
          </main>
        </div>
        <Toaster />
        <ConfirmHost />
      </div>
    </PortalScopeProvider>
  )
}
