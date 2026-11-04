import { NextRequest } from "next/server"
import { countStoryLinkOpen, findStoryByShortCode, plainLinkResponse, storyClassBookingPath, storyLinkRedirect, storyPagePath } from "@/lib/instagram-stories/short-link"
import { loadStoryAvailability } from "@/lib/instagram-stories/story-availability"
import { getAppBaseUrl } from "@/lib/studio-links"

// The short booking link printed on an auto story ("thecurrent.app/s/k7q2mx") and sent to people
// who reply to it. It opens the booking page on that class. A story with several classes, or a class
// that is full, finished or cancelled by now, opens the story's page instead: each class with its
// live state and, when none can be booked, other classes with space.

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const story = await findStoryByShortCode(code)
  if (!story) return plainLinkResponse("This booking link is not valid.", 404)

  const base = getAppBaseUrl(request.nextUrl.origin)
  let target = new URL(storyPagePath(story.subdomain, story.post.shortCode), base)
  if (story.classIds.length === 1) {
    // If the live check fails, the class's booking page as before (it still refuses a started class).
    const availability = await loadStoryAvailability({ post: story.post, baseUrl: base, withAlternatives: false }).catch(() => null)
    if (!availability || availability.classes[0]?.state === "open") {
      target = new URL(
        storyClassBookingPath({ subdomain: story.subdomain, studioId: story.post.studioId, classSessionId: story.post.classSessionId, startTime: story.post.classStartTime }),
        base
      )
    }
  }
  await countStoryLinkOpen(request, story.post.id)
  return storyLinkRedirect(target)
}
