import { redirect } from "next/navigation"
import { cookies } from "next/headers"
import { getSession } from "@/lib/session"
import { Sidebar } from "@/components/layout/sidebar"
import { DashboardLookFlag } from "@/components/layout/dashboard-look-flag"
import { DashboardPopupBrand } from "@/components/layout/dashboard-popup-brand"
import { DemoEntryScrollReset } from "@/components/layout/demo-entry-scroll-reset"
import { StudioDateLocale } from "@/components/layout/studio-date-locale"
import { SupportWidget } from "@/components/support/support-widget"
import { AssistantWidget } from "@/components/assistant/assistant-widget"
import { isAssistantOnForSession } from "@/lib/assistant/access"
import { StudioSupportAccessBanner } from "@/components/layout/studio-support-access-banner"
import { DEFAULT_DASHBOARD_BRAND, buildDashboardBrandCssVariables, resolveDashboardDeepColor } from "@/lib/dashboard-brand"
import { DEMO_THEME_PRIMARY_COLOR_COOKIE, resolveDemoThemePrimaryColor } from "@/lib/demo-theme"
import { signInPathForCurrentPage } from "@/lib/sign-in-redirect"
import { getStudioShellContext } from "@/lib/studio-shell-context"
import type { CSSProperties } from "react"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()

  if (!session?.user) {
    // Signed out: to the sign-in page, which brings them back to the page they asked for.
    redirect(await signInPathForCurrentPage())
  }

  const isStudioScopedRole = session.user.role === "OWNER" || session.user.role === "TEACHER"
  const studioShellContext = isStudioScopedRole ? await getStudioShellContext(session.user) : null

  if (studioShellContext?.studioMissing && !session.user.isDemoSession) {
    // The studio this sign-in belonged to is gone, so there is nothing to show: an empty
    // dashboard helps nobody. Treat it as signed out.
    redirect(await signInPathForCurrentPage({ ended: true }))
  }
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

  // The owner's own assistant takes the help bubble's corner when CURRENT has switched it on for the studio.
  const assistantOn = !session.user.isDemoSession && (await isAssistantOnForSession(session.user))

  const brandVariables = isStudioScopedRole
    ? // A pale studio colour is deepened for the dashboards so buttons, icons and links stay readable.
      (buildDashboardBrandCssVariables(studioPrimaryColor) as CSSProperties)
    : undefined

  const brandRecord = brandVariables as Record<string, string> | undefined
  const popupBrand =
    brandRecord && brandRecord["--studio-deep"] !== DEFAULT_DASHBOARD_BRAND
      ? { accent: brandRecord["--studio-600"], strong: brandRecord["--studio-700"], soft: brandRecord["--studio-50"] }
      : null

  return (
    // dash-frame: phone and accessibility fixes only (globals.css); the look is unchanged.
    // On phones the sidebar's top bar sits in the page flow (column), from lg up it is a row as before.
    <div
      className={`app-ui-scope dash-frame flex h-dvh min-h-screen flex-col overflow-x-hidden bg-gray-50 lg:flex-row ${isStudioScopedRole ? "studio-brand-scope" : ""}`}
      style={brandVariables}
    >
      {/* Pop-ups open outside this frame; give them the studio's colour too (not needed for CURRENT's red). */}
      {popupBrand ? <DashboardPopupBrand accent={popupBrand.accent} strong={popupBrand.strong} soft={popupBrand.soft} /> : null}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[150] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-gray-900 focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <StudioDateLocale country={studioShellContext?.studioCountry} />
      <Sidebar initialModuleAccess={studioShellContext ?? undefined} />
      {/* className stays the first attribute: scripts/tests/support-widget-layout-logic.ts reads it. */}
      <main className="app-scrollbar min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-gray-50 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] [--dash-pad-b:calc(env(safe-area-inset-bottom)+5.5rem)] focus:outline-none lg:pb-8 lg:[--dash-pad-b:2rem]" id="main-content" tabIndex={-1}>
        <DemoEntryScrollReset />
        {session.user.supportAccess ? (
          <StudioSupportAccessBanner
            studioId={session.user.supportAccess.studioId}
            studioName={session.user.supportAccess.studioName}
            actorEmail={session.user.supportAccess.actorEmail}
            expiresAt={session.user.supportAccess.expiresAt}
          />
        ) : null}
        <DashboardLookFlag look={studioShellContext?.simpleMenuEnabled ? "simple" : null}>{children}</DashboardLookFlag>
      </main>
      {/* The help button is a solid circle with a white icon, so it uses the deepened colour too. */}
      {assistantOn ? <AssistantWidget brandColor={resolveDashboardDeepColor(studioPrimaryColor)} studioName={studioShellContext?.studioName} firstName={session.user.firstName} /> : null}
      <SupportWidget
        brandColor={isStudioScopedRole ? resolveDashboardDeepColor(studioPrimaryColor) : studioPrimaryColor || undefined}
        assistantOn={assistantOn}
      />
    </div>
  )
}
