import { redirect } from "next/navigation"
import { cookies } from "next/headers"
import { getSession } from "@/lib/session"
import { Sidebar } from "@/components/layout/sidebar"
import { DemoEntryScrollReset } from "@/components/layout/demo-entry-scroll-reset"
import { SupportWidget } from "@/components/support/support-widget"
import { StudioSupportAccessBanner } from "@/components/layout/studio-support-access-banner"
import { buildStudioBrandCssVariables } from "@/lib/brand-color"
import { DEMO_THEME_PRIMARY_COLOR_COOKIE, resolveDemoThemePrimaryColor } from "@/lib/demo-theme"
import { getStudioShellContext } from "@/lib/studio-shell-context"
import { PortalScopeProvider } from "@/components/ui/portal-scope"
import { Toaster } from "@/components/ui/toast"
import { ConfirmHost } from "@/components/ui/confirm-dialog"
import type { CSSProperties } from "react"

// One theme for every staff dashboard (studio, teacher, HQ, sales). The same classes and
// brand variables are handed to pop-ups, which render outside this frame.
const DASHBOARD_SCOPE_CLASS = "app-ui-scope studio-brand-scope dash-scope"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  if (!session?.user) {
    redirect("/login")
  }

  const isStudioScopedRole = session.user.role === "OWNER" || session.user.role === "TEACHER"
  const studioShellContext = isStudioScopedRole ? await getStudioShellContext(session.user) : null
  let studioPrimaryColor: string | null = studioShellContext?.primaryColor ?? null

  if (session.user.isDemoSession) {
    const cookieStore = await cookies()
    const demoThemePrimaryColor = resolveDemoThemePrimaryColor(
      cookieStore.get(DEMO_THEME_PRIMARY_COLOR_COOKIE)?.value
    )
    if (demoThemePrimaryColor) {
      studioPrimaryColor = demoThemePrimaryColor
    }
  }

  const brandVariables = isStudioScopedRole
    ? (buildStudioBrandCssVariables(studioPrimaryColor) as CSSProperties)
    : undefined

  return (
    <PortalScopeProvider className={DASHBOARD_SCOPE_CLASS} style={brandVariables}>
      {/* The app only loads DM Sans up to weight 500, so headings were browser-faked bold.
          This adds the real 600-700 weights for the dashboards. Same font file, so no extra font download. */}
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@600..700&display=swap"
        precedence="default"
      />
      <div
        className={`${DASHBOARD_SCOPE_CLASS} flex h-dvh min-h-screen flex-col overflow-x-hidden bg-gray-50 lg:flex-row`}
        style={brandVariables}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[150] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-gray-900 focus:shadow-lg focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>
        <Sidebar initialModuleAccess={studioShellContext ?? undefined} />
        {/* className stays the first attribute: scripts/tests/support-widget-layout-logic.ts reads it. */}
        <main className="app-scrollbar min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-gray-50 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] focus:outline-none lg:pb-8" id="main-content" tabIndex={-1}>
          <DemoEntryScrollReset />
          {session.user.supportAccess ? (
            <StudioSupportAccessBanner
              studioId={session.user.supportAccess.studioId}
              studioName={session.user.supportAccess.studioName}
              actorEmail={session.user.supportAccess.actorEmail}
              expiresAt={session.user.supportAccess.expiresAt}
            />
          ) : null}
          {children}
        </main>
        <SupportWidget brandColor={studioPrimaryColor || undefined} />
        <Toaster />
        <ConfirmHost />
      </div>
    </PortalScopeProvider>
  )
}
