import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"
import { isDemoReadOnlyExemptApiPath } from "@/lib/demo-read-only"
import { PAGE_PATH_HEADER, buildSignInPath, isDashboardPath, isSessionCookieName } from "@/lib/sign-in-return"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export async function middleware(request: NextRequest) {
  const forwardedHeaders = new Headers(request.headers)
  forwardedHeaders.set("x-current-request-method", request.method)
  forwardedHeaders.set("x-current-request-path", request.nextUrl.pathname)
  const continueRequest = () =>
    NextResponse.next({
      request: {
        headers: forwardedHeaders,
      },
    })

  if (!request.nextUrl.pathname.startsWith("/api/")) {
    return handleDashboardPage(request)
  }

  if (SAFE_METHODS.has(request.method)) {
    return continueRequest()
  }

  // The demo is read-only for everyone (November 2026). The /api/demo/* write routes had no sign-in
  // at all, so a caller without the demo cookie could edit demo clients and read their login secrets.
  const pathname = request.nextUrl.pathname
  if (pathname === "/api/demo" || pathname.startsWith("/api/demo/")) {
    return NextResponse.json({ error: "Demo account is read-only" }, { status: 403 })
  }

  if (isDemoReadOnlyExemptApiPath(request.nextUrl.pathname)) {
    return continueRequest()
  }

  const token = await getToken({
    req: request,
    secret: process.env.NEXTAUTH_SECRET,
  })

  if (token?.isDemoSession) {
    return NextResponse.json(
      {
        error: "Demo account is read-only",
      },
      { status: 403 }
    )
  }

  return continueRequest()
}

/**
 * Dashboard pages (owner, teacher, CURRENT team). Someone with no sign-in at all goes straight to
 * the sign-in page, which brings them back to the page they asked for. Everyone else carries on
 * exactly as before; the page's address is passed along so the server can do the same for a
 * sign-in that has stopped working. Any trouble here falls back to the pages' own checks.
 */
function handleDashboardPage(request: NextRequest) {
  try {
    const { pathname, search } = request.nextUrl
    if (!isDashboardPath(pathname)) return NextResponse.next()

    const pagePath = `${pathname}${search}`
    const signedIn = request.cookies.getAll().some((cookie) => isSessionCookieName(cookie.name))
    if (!signedIn && (request.method === "GET" || request.method === "HEAD")) {
      return NextResponse.redirect(new URL(buildSignInPath({ returnTo: pagePath }), request.url))
    }

    const pageHeaders = new Headers(request.headers)
    pageHeaders.set(PAGE_PATH_HEADER, pagePath)
    return NextResponse.next({ request: { headers: pageHeaders } })
  } catch {
    return NextResponse.next()
  }
}

export const config = {
  matcher: ["/api/:path*", "/studio/:path*", "/teacher/:path*", "/hq/:path*", "/sales/:path*"],
}
