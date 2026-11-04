import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { buildClassBookingLinkPath, signClassBookingLink } from "@/lib/class-booking-link"
import { db } from "@/lib/db"
import { normalizeStoryShortCode, storyPostClassIds } from "./logic"

// The short links printed on auto stories and sent in reply DMs. /s/<code> opens the booking page on
// the story's class (or, for a story with several classes, a page listing them); /s/<code>/<n>
// opens the story's nth class. After a class, the timetable opens instead.

const LINK_PREVIEW_AGENTS = /facebookexternalhit|facebot|instagram.*bot|whatsapp|twitterbot|slackbot|discordbot|linkedinbot|telegrambot|bot\b|crawler|spider/i

export const STORY_LINK_UTM = { utm_source: "instagram", utm_medium: "story", utm_campaign: "auto-story" } as const

export function plainLinkResponse(message: string, status: number) {
  return new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow" } })
}

export async function findStoryByShortCode(rawCode: string) {
  const code = normalizeStoryShortCode(rawCode)
  if (!code) return null
  const post = await db.instagramStoryPost
    .findUnique({ where: { shortCode: code }, select: { id: true, studioId: true, shortCode: true, classSessionId: true, classSessionIds: true, classStartTime: true, design: true } })
    .catch(() => null)
  if (!post) return null
  const studio = await db.studio.findUnique({ where: { id: post.studioId }, select: { subdomain: true } })
  if (!studio) return null
  return { post, classIds: storyPostClassIds(post), subdomain: studio.subdomain }
}

/** The story's own page: its classes with live places, and other classes when none can be booked. */
export function storyPagePath(subdomain: string, shortCode: string) {
  return `/${encodeURIComponent(subdomain)}/story/${shortCode}?${new URLSearchParams(STORY_LINK_UTM).toString()}`
}

/** The booking page on one class (signed, so it opens even past the booking window), or the timetable once it has started. */
export function storyClassBookingPath(params: { subdomain: string; studioId: string; classSessionId: string; startTime: Date | null; now?: Date }) {
  const ahead = params.startTime ? params.startTime.getTime() > (params.now ?? new Date()).getTime() : true
  const path = ahead
    ? buildClassBookingLinkPath({
        subdomain: params.subdomain,
        classSessionId: params.classSessionId,
        code: signClassBookingLink({ studioId: params.studioId, classSessionId: params.classSessionId }),
      })
    : `/${encodeURIComponent(params.subdomain)}/book`
  const [pathname, query = ""] = path.split("?")
  const search = new URLSearchParams(query)
  for (const [key, value] of Object.entries(STORY_LINK_UTM)) search.set(key, value)
  return `${pathname}?${search.toString()}`
}

/** Link previews (Instagram, WhatsApp, Slack...) fetch the link too; only people count as opens. */
export async function countStoryLinkOpen(request: NextRequest, postId: string) {
  if (LINK_PREVIEW_AGENTS.test(request.headers.get("user-agent") || "")) return
  await db.instagramStoryPost.update({ where: { id: postId }, data: { linkOpens: { increment: 1 } } }).catch(() => null)
}

export function storyLinkRedirect(target: URL) {
  return NextResponse.redirect(target, { status: 302, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } })
}
