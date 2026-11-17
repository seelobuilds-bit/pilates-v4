import { NextRequest } from "next/server"
import { verifyClientTokenValue } from "@/lib/client-auth"
import { db } from "@/lib/db"
import { privateJson } from "@/lib/private-api-response"
import {
  normalizeReferralLinkCode,
  parseReferralCookie,
  referralCookieName,
  referralCookieValue,
  REFERRAL_ATTRIBUTION_DAYS,
} from "@/lib/referral-logic"
import { isLinkPreviewAgent } from "@/lib/qr-code-logic"
import { isMissingReferralTable, loadLiveReferralProgram, recordReferralSignup } from "@/lib/referrals"
import { recordReferralVersionUse } from "@/lib/referral-split-test"

// A friend arrived on the booking page with a member's code in the address ("?ref=MARY7K2Q"). That
// happens when a member forwards the page their own link opened, or the friend comes back to it in
// another browser, so the invite cookie from /r/CODE isn't there. This remembers the member the
// same way /r/CODE does (same cookie, same 30 days), so the friend's sign-up still counts. It
// answers the same whether or not anything was counted, and it never blocks the booking page.

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  const nothing = () => privateJson({ ok: true })
  try {
    const body = (await request.json().catch(() => null)) as { code?: unknown } | null
    const code = normalizeReferralLinkCode(body?.code)
    if (!code) return nothing()
    // Link previews and crawlers are never counted, the same as on /r/CODE.
    if (isLinkPreviewAgent(request.headers.get("user-agent"))) return nothing()
    const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true, name: true, subdomain: true } })
    if (!studio) return nothing()
    const program = await loadLiveReferralProgram(studio.id)
    if (!program) return nothing()
    const link = await db.clientReferralLink.findUnique({
      where: { code },
      select: { id: true, code: true, studioId: true, clientId: true, client: { select: { isActive: true } } },
    })
    if (!link || link.studioId !== studio.id || !link.client.isActive) return nothing()

    // The member looking at their own page (signed in on this studio's site) is not a friend.
    const signedIn = verifyClientTokenValue(request.cookies.get(`client_token_${studio.subdomain}`)?.value)
    const visitorClientId = signedIn && signedIn.studioId === studio.id ? signedIn.clientId : null
    if (visitorClientId === link.clientId) return nothing()

    const cookieName = referralCookieName(studio.id)
    const response = nothing()
    if (visitorClientId) {
      // Already signed in to an account of their own: counted now if they have never been a
      // customer, and the invite is used up either way (the same rule as signing in). Their visit
      // is not an "open": the code stays in their address, so every later visit would count again.
      const visitor = await db.client.findFirst({
        where: { id: visitorClientId, studioId: studio.id, isActive: true },
        select: { id: true, email: true, firstName: true },
      })
      if (visitor) {
        await recordReferralSignup({ studio, client: visitor, cookieValue: referralCookieValue(link.code), existingAccount: true })
        if (request.cookies.get(cookieName)) response.cookies.delete(cookieName)
        return response
      }
    }

    // /r/CODE has just counted this visit and left its cookie: nothing more to do.
    if (parseReferralCookie(request.cookies.get(cookieName)?.value)?.code === link.code) return response
    await db.clientReferralLink.update({ where: { id: link.id }, data: { opens: { increment: 1 } } }).catch(() => null)
    // While a split test runs, the open also counts for the member's version (never throws).
    await recordReferralVersionUse({ studioId: studio.id, link, opened: true })
    response.cookies.set(cookieName, referralCookieValue(link.code), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: REFERRAL_ATTRIBUTION_DAYS * 24 * 60 * 60,
    })
    return response
  } catch (error) {
    if (!isMissingReferralTable(error)) console.error("Failed to remember a forwarded invite:", error)
    return nothing()
  }
}
