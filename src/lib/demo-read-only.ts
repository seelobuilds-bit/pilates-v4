// The demo login is read-only, but its cookie stays in the browser for 7 days and
// rides along on members' own booking and payment calls. These API areas never act
// as the signed-in studio account (member login, signed links, public forms or the
// website tracker on studios' own sites), so the demo cookie must not block them.
// scripts/tests/demo-read-only-scope-logic.ts checks that none of them can reach the
// studio login.
export const DEMO_READ_ONLY_EXEMPT_API_PREFIXES = [
  "/api/analytics/track",
  "/api/auth",
  "/api/booking",
  "/api/demo-booking",
  "/api/forms",
  "/api/marketing/opt-out",
  "/api/membership-arrangements",
  "/api/monitoring/frontend-error",
  "/api/payments/checkouts",
  "/api/reviews",
  "/api/site-access",
] as const

export function isDemoReadOnlyExemptApiPath(pathname: string) {
  return DEMO_READ_ONLY_EXEMPT_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}
