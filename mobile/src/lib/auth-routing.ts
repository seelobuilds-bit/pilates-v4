import type { MobileRole, MobileStudioAppFeatures } from "../types/mobile"

export type AppRoute =
  | "/(app)"
  | "/(app)/schedule"
  | "/(app)/inbox"
  | "/(app)/workspace"
  | "/(app)/profile"
  | "/(app)/reports"
  | "/(app)/people"
  | "/(app)/classes"
  | "/(app)/class-flows"
  | "/(app)/teachers"
  | "/(app)/locations"
  | "/(app)/invoices"
  | "/(app)/payments"
  | "/(app)/store"
  | "/(app)/vault"
  | "/(app)/plans"
  | "/(app)/community"
  | "/(app)/marketing"
  | "/(app)/social"
  | "/(app)/leaderboards"
  | "/(app)/refer-a-friend"
  | "/(app)/add-receipt"

const APP_ROUTE_ALLOWLIST = new Set<AppRoute>([
  "/(app)",
  "/(app)/schedule",
  "/(app)/inbox",
  "/(app)/workspace",
  "/(app)/profile",
  "/(app)/reports",
  "/(app)/people",
  "/(app)/classes",
  "/(app)/class-flows",
  "/(app)/teachers",
  "/(app)/locations",
  "/(app)/invoices",
  "/(app)/payments",
  "/(app)/store",
  "/(app)/vault",
  "/(app)/plans",
  "/(app)/community",
  "/(app)/marketing",
  "/(app)/social",
  "/(app)/leaderboards",
  "/(app)/refer-a-friend",
  "/(app)/add-receipt",
])

type RouteVisibilityContext = {
  role?: MobileRole | null
  features?: MobileStudioAppFeatures | null
  /** The studio's new member look (bootstrap memberApp.newLook). Members then start on Home. */
  memberNewLook?: boolean
}

/** Where a member's "home" is: Bookings today, Home with the new member look. */
function clientStartRoute(context?: RouteVisibilityContext): AppRoute {
  return context?.memberNewLook === true ? "/(app)" : "/(app)/schedule"
}

function roleMatches(role: MobileRole | null | undefined, allowedRoles: MobileRole[]) {
  if (!role) return true
  return allowedRoles.includes(role)
}

function featureIsEnabled(features: MobileStudioAppFeatures | null | undefined, key: keyof MobileStudioAppFeatures) {
  return !features || features[key] !== false
}

function routeFeatureKey(route: AppRoute, role?: MobileRole | null): keyof MobileStudioAppFeatures | null {
  if (route === "/(app)/reports") return role === "TEACHER" ? "teacherReportsEnabled" : "reportsEnabled"
  // Accounting sits under Reports on the website; the screen also checks the Accounting switch itself.
  if (route === "/(app)/add-receipt") return "reportsEnabled"
  if (route === "/(app)/inbox") return role === "TEACHER" ? "teacherInboxEnabled" : "inboxEnabled"
  if (route === "/(app)/class-flows") return "classFlowsEnabled"
  if (route === "/(app)/invoices") return "invoicesEnabled"
  if (route === "/(app)/store") return "storeEnabled"
  if (route === "/(app)/vault") return "vaultEnabled"
  if (route === "/(app)/community") return "communityEnabled"
  if (route === "/(app)/marketing") return "marketingEnabled"
  if (route === "/(app)/social") return "socialEnabled"
  if (route === "/(app)/leaderboards") return "leaderboardsEnabled"
  return null
}

function routeAllowedRoles(route: AppRoute): MobileRole[] | null {
  if (route === "/(app)" || route === "/(app)/schedule" || route === "/(app)/profile") return ["OWNER", "TEACHER", "CLIENT"]
  if (route === "/(app)/workspace") return ["OWNER", "TEACHER"]
  if (route === "/(app)/reports") return ["OWNER", "TEACHER"]
  if (route === "/(app)/inbox") return ["OWNER", "TEACHER", "CLIENT"]
  if (route === "/(app)/people" || route === "/(app)/class-flows" || route === "/(app)/invoices") return ["OWNER", "TEACHER"]
  if (route === "/(app)/vault" || route === "/(app)/leaderboards") return ["OWNER", "TEACHER", "CLIENT"]
  if (route === "/(app)/plans" || route === "/(app)/refer-a-friend") return ["CLIENT"]
  if (route === "/(app)/classes" || route === "/(app)/teachers" || route === "/(app)/locations" || route === "/(app)/payments" || route === "/(app)/marketing") return ["OWNER"]
  if (route === "/(app)/add-receipt") return ["OWNER"]
  if (route === "/(app)/store") return ["OWNER", "CLIENT"]
  if (route === "/(app)/community" || route === "/(app)/social") return ["OWNER", "TEACHER"]
  return null
}

export function isAllowedAppRoute(value: unknown): value is AppRoute {
  if (typeof value !== "string") return false
  return APP_ROUTE_ALLOWLIST.has(value as AppRoute)
}

export function isVisibleAppRoute(route: AppRoute, context?: RouteVisibilityContext): boolean {
  const allowedRoles = routeAllowedRoles(route)
  if (allowedRoles && !roleMatches(context?.role, allowedRoles)) return false

  const featureKey = routeFeatureKey(route, context?.role)
  return featureKey ? featureIsEnabled(context?.features, featureKey) : true
}

export function parseRequestedAppRoute(segments: string[], context?: RouteVisibilityContext): AppRoute {
  const section = segments[1]
  if (!section || section === "index") return "/(app)"

  const candidate = `/(app)/${section}`
  if (isAllowedAppRoute(candidate) && isVisibleAppRoute(candidate, context)) {
    return candidate
  }

  return "/(app)"
}

export function resolveActiveAppRouteRedirect(segments: string[], context?: RouteVisibilityContext): AppRoute | null {
  if (segments[0] !== "(app)") return null

  const section = segments[1]
  if (!section || section === "index") return context?.role === "CLIENT" && context?.memberNewLook !== true ? "/(app)/schedule" : null

  const candidate = `/(app)/${section}`
  if (isAllowedAppRoute(candidate) && isVisibleAppRoute(candidate, context)) {
    return null
  }

  return "/(app)"
}

export function resolvePostLoginRoute(params: {
  pendingPushRoute: AppRoute | null
  postLoginRoute: AppRoute | null
  role?: MobileRole | null
  features?: MobileStudioAppFeatures | null
  memberNewLook?: boolean
}): AppRoute {
  const context = { role: params.role, features: params.features, memberNewLook: params.memberNewLook }

  if (params.pendingPushRoute && isAllowedAppRoute(params.pendingPushRoute) && isVisibleAppRoute(params.pendingPushRoute, context)) {
    return params.pendingPushRoute === "/(app)" && params.role === "CLIENT" ? clientStartRoute(context) : params.pendingPushRoute
  }

  if (params.postLoginRoute && isAllowedAppRoute(params.postLoginRoute) && isVisibleAppRoute(params.postLoginRoute, context)) {
    return params.postLoginRoute === "/(app)" && params.role === "CLIENT" ? clientStartRoute(context) : params.postLoginRoute
  }

  return params.role === "CLIENT" ? clientStartRoute(context) : "/(app)"
}
