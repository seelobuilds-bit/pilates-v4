import { NextRequest, NextResponse } from "next/server"
import { getToken } from "next-auth/jwt"
import {
  createDemoOwnerSessionCookieValue,
  getNextAuthSessionCookieName,
  shouldUseSecureNextAuthCookie,
} from "@/lib/demo-session"
import { getDemoStudioContext } from "@/lib/demo-studio"
import { DEMO_THEME_PRIMARY_COLOR_COOKIE } from "@/lib/demo-theme"

function sanitizeNextPath(rawNext: string | null) {
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//")) return "/demo"
  if (rawNext === "/studio") return "/demo"
  if (rawNext.startsWith("/studio/")) return rawNext.replace(/^\/studio/, "/demo")
  if (rawNext === "/demo" || rawNext.startsWith("/demo/")) return rawNext
  return "/demo"
}

export async function GET(request: NextRequest) {
  const existingToken = await getToken({
    req: request,
    secret: process.env.NEXTAUTH_SECRET,
  })

  // Never let the public demo entry carry a real authenticated session into /studio.
  // If someone is already logged in, keep them on the isolated /demo surface.
  if (existingToken?.sub && !existingToken.isDemoSession) {
    return NextResponse.redirect(new URL(sanitizeNextPath(request.nextUrl.searchParams.get("next")), request.url))
  }

  const demoStudio = await getDemoStudioContext()
  if (!demoStudio) {
    return NextResponse.redirect(new URL("/login?error=demo-unavailable", request.url))
  }

  const cookieValue = await createDemoOwnerSessionCookieValue()
  if (!cookieValue) {
    return NextResponse.redirect(new URL("/login?error=demo-unavailable", request.url))
  }

  const useSecureCookie = shouldUseSecureNextAuthCookie(request.nextUrl.protocol)
  const cookieName = getNextAuthSessionCookieName(useSecureCookie)
  const alternateCookieName = getNextAuthSessionCookieName(!useSecureCookie)
  const target = sanitizeNextPath(request.nextUrl.searchParams.get("next"))
  const redirectUrl = new URL(target, request.url)
  redirectUrl.searchParams.set("demo", "1")
  const response = NextResponse.redirect(redirectUrl)

  response.cookies.set({
    name: cookieName,
    value: cookieValue,
    httpOnly: true,
    sameSite: "lax",
    secure: useSecureCookie,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  })
  response.cookies.delete(alternateCookieName)
  response.cookies.delete(DEMO_THEME_PRIMARY_COLOR_COOKIE)

  return response
}
