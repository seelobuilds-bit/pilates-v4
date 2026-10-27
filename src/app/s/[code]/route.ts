import { NextRequest } from "next/server"
import { STORY_LINK_UTM, countStoryLinkOpen, findStoryByShortCode, plainLinkResponse, storyClassBookingPath, storyLinkRedirect } from "@/lib/instagram-stories/short-link"
import { getAppBaseUrl } from "@/lib/studio-links"

// The short booking link printed on an auto story ("thecurrent.app/s/k7q2mx") and sent to people
// who reply to it. It opens the booking page on that class; after the class it opens the timetable.
// A story with several classes opens a page listing them, each with its own Book button.

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const story = await findStoryByShortCode(code)
  if (!story) return plainLinkResponse("This booking link is not valid.", 404)

  const base = getAppBaseUrl(request.nextUrl.origin)
  let target: URL
  if (story.classIds.length > 1) {
    target = new URL(`/${encodeURIComponent(story.subdomain)}/story/${story.post.shortCode}`, base)
    for (const [key, value] of Object.entries(STORY_LINK_UTM)) target.searchParams.set(key, value)
  } else {
    target = new URL(
      storyClassBookingPath({ subdomain: story.subdomain, studioId: story.post.studioId, classSessionId: story.post.classSessionId, startTime: story.post.classStartTime }),
      base
    )
  }
  await countStoryLinkOpen(request, story.post.id)
  return storyLinkRedirect(target)
}
