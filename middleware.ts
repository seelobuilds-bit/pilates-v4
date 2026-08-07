import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"

const SAFE_PREFIXES = ["/api/auth", "/api/booking", "/api/monitoring/frontend-error", "/api/site-access"]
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
    return continueRequest()
  }

  if (SAFE_METHODS.has(request.method)) {
    return continueRequest()
  }

  if (SAFE_PREFIXES.some((prefix) => request.nextUrl.pathname.startsWith(prefix))) {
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

export const config = {
  matcher: ["/api/:path*"],
}
