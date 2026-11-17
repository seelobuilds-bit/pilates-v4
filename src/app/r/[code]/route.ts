import { NextRequest, NextResponse } from "next/server"
import { verifyClientTokenValue } from "@/lib/client-auth"
import { db } from "@/lib/db"
import { normalizeReferralLinkCode, referralCookieName, referralCookieValue, REFERRAL_ATTRIBUTION_DAYS } from "@/lib/referral-logic"
import { isMissingReferralTable, loadLiveReferralProgram, resolveReferralTarget } from "@/lib/referrals"
import { recordReferralVersionUse } from "@/lib/referral-split-test"
import { getAppBaseUrl } from "@/lib/studio-links"

// A member's share link ("thecurrent.app/r/MARY7K2Q"). It remembers the member for 30 days so the
// friend's sign-up is counted, and opens the studio's booking page (with the friend's code when the
// studio gives one). The member's code stays in that page's address ("ref="), so a forwarded page
// still counts (see /api/booking/[subdomain]/referral/friend). When the programme is off it just
// opens the booking page.

export const dynamic = "force-dynamic"

const HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" }
const LINK_PREVIEW_AGENTS = /facebookexternalhit|facebot|instagram.*bot|whatsapp|twitterbot|slackbot|discordbot|linkedinbot|telegrambot|googlebot|bingbot|bot\b|crawler|spider|preview/i

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: rawCode } = await params
  const code = normalizeReferralLinkCode(rawCode)
  const link = code
    ? await db.clientReferralLink
        .findUnique({ where: { code }, select: { id: true, code: true, studioId: true, clientId: true, client: { select: { isActive: true, studio: { select: { id: true, subdomain: true } } } } } })
        .catch((error) => {
          if (!isMissingReferralTable(error)) console.error("Failed to open referral link:", error)
          return null
        })
    : null
  if (!link) {
    return new NextResponse("This invite link is not valid.", { status: 404, headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" } })
  }

  const studio = link.client.studio
  const program = link.client.isActive ? await loadLiveReferralProgram(studio.id).catch(() => null) : null
  const target = await resolveReferralTarget(studio, program, link.code).catch(() => `/${encodeURIComponent(studio.subdomain)}/book`)
  const response = NextResponse.redirect(new URL(target, getAppBaseUrl(request.nextUrl.origin)), { status: 302, headers: HEADERS })
  if (!program || LINK_PREVIEW_AGENTS.test(request.headers.get("user-agent") || "")) return response
  // The member opening their own link (signed in on this studio's site) is not a friend's open.
  if (isLinkOwner(request, studio, link.clientId)) return response

  response.cookies.set(referralCookieName(studio.id), referralCookieValue(link.code), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: REFERRAL_ATTRIBUTION_DAYS * 24 * 60 * 60,
  })
  await db.clientReferralLink.update({ where: { id: link.id }, data: { opens: { increment: 1 } } }).catch(() => null)
  // While a split test runs, the open also counts for the member's version (never throws).
  await recordReferralVersionUse({ studioId: studio.id, link, opened: true })
  return response
}

// True only when the visitor is signed in on this studio's booking site as the member who owns
// the link. Signed-out visitors and anyone else count as normal.
function isLinkOwner(request: NextRequest, studio: { id: string; subdomain: string }, clientId: string) {
  const member = verifyClientTokenValue(request.cookies.get(`client_token_${studio.subdomain}`)?.value)
  return Boolean(member && member.clientId === clientId && member.studioId === studio.id)
}
