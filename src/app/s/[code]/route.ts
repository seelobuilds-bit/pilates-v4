import { NextRequest, NextResponse } from "next/server"
import { buildClassBookingLinkPath, signClassBookingLink } from "@/lib/class-booking-link"
import { db } from "@/lib/db"
import { normalizeStoryShortCode } from "@/lib/instagram-stories/logic"
import { getAppBaseUrl } from "@/lib/studio-links"

// The short booking link printed on an auto story ("thecurrent.app/s/k7q2mx") and sent to people
// who reply to it. It opens the booking page on that class; after the class it opens the timetable.

const LINK_PREVIEW_AGENTS = /facebookexternalhit|facebot|instagram.*bot|whatsapp|twitterbot|slackbot|discordbot|linkedinbot|telegrambot|bot\b|crawler|spider/i

function plain(message: string, status: number) {
  return new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow" } })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: rawCode } = await params
  const code = normalizeStoryShortCode(rawCode)
  if (!code) return plain("This booking link is not valid.", 404)

  const post = await db.instagramStoryPost
    .findUnique({ where: { shortCode: code }, select: { id: true, studioId: true, classSessionId: true, classStartTime: true } })
    .catch(() => null)
  if (!post) return plain("This booking link is not valid.", 404)
  const studio = await db.studio.findUnique({ where: { id: post.studioId }, select: { subdomain: true } })
  if (!studio) return plain("This booking link is not valid.", 404)

  const base = getAppBaseUrl(request.nextUrl.origin)
  const classStillAhead = post.classStartTime.getTime() > Date.now()
  const target = new URL(
    classStillAhead
      ? buildClassBookingLinkPath({
          subdomain: studio.subdomain,
          classSessionId: post.classSessionId,
          code: signClassBookingLink({ studioId: post.studioId, classSessionId: post.classSessionId }),
        })
      : `/${encodeURIComponent(studio.subdomain)}/book`,
    base
  )
  target.searchParams.set("utm_source", "instagram")
  target.searchParams.set("utm_medium", "story")
  target.searchParams.set("utm_campaign", "auto-story")

  const userAgent = request.headers.get("user-agent") || ""
  if (!LINK_PREVIEW_AGENTS.test(userAgent)) {
    await db.instagramStoryPost.update({ where: { id: post.id }, data: { linkOpens: { increment: 1 } } }).catch(() => null)
  }
  return NextResponse.redirect(target, { status: 302, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } })
}
