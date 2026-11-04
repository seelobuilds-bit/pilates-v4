import { NextRequest } from "next/server"
import { storyDesignClasses, type StoryDesign } from "@/lib/instagram-stories/design"
import { parseStoryClassPosition } from "@/lib/instagram-stories/logic"
import { countStoryLinkOpen, findStoryByShortCode, plainLinkResponse, storyClassBookingPath, storyLinkRedirect, storyPagePath } from "@/lib/instagram-stories/short-link"
import { loadStoryAvailability } from "@/lib/instagram-stories/story-availability"
import { getAppBaseUrl } from "@/lib/studio-links"

// One class of a story with several ("thecurrent.app/s/k7q2mx/2" is its second class), as sent in
// the reply DM. Opens the booking page on that class; once it is full, finished or cancelled, the
// story's page (live state of each class and, when none can be booked, other classes with space).

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string; position: string }> }) {
  const { code, position: rawPosition } = await params
  const position = parseStoryClassPosition(rawPosition)
  const story = await findStoryByShortCode(code)
  if (!story || !position || position > story.classIds.length) return plainLinkResponse("This booking link is not valid.", 404)

  const base = getAppBaseUrl(request.nextUrl.origin)
  const classSessionId = story.classIds[position - 1]
  const availability = await loadStoryAvailability({ post: story.post, baseUrl: base, withAlternatives: false }).catch(() => null)
  const live = availability?.classes.find((item) => item.position === position)
  let target: URL
  if (live && live.state !== "open") {
    target = new URL(storyPagePath(story.subdomain, story.post.shortCode), base)
  } else {
    // The live start time (the studio may have moved the class); the saved one only if the check failed.
    const saved = storyDesignClasses(story.post.design as unknown as StoryDesign, { classSessionId: story.post.classSessionId, startTime: story.post.classStartTime })
    const startIso = saved.find((item) => item.classSessionId === classSessionId)?.startTime ?? (position === 1 ? story.post.classStartTime.toISOString() : null)
    const startTime = live?.startTime ?? (startIso ? new Date(startIso) : null)
    target = new URL(storyClassBookingPath({ subdomain: story.subdomain, studioId: story.post.studioId, classSessionId, startTime }), base)
  }
  await countStoryLinkOpen(request, story.post.id)
  return storyLinkRedirect(target)
}
