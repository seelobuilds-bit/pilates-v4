import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"
import { isDemoReadOnlyExemptApiPath } from "@/lib/demo-read-only"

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

export const config = {
  matcher: ["/api/:path*"],
}
