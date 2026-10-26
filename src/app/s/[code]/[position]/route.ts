import { NextRequest } from "next/server"
import { storyDesignClasses, type StoryDesign } from "@/lib/instagram-stories/design"
import { parseStoryClassPosition } from "@/lib/instagram-stories/logic"
import { countStoryLinkOpen, findStoryByShortCode, plainLinkResponse, storyClassBookingPath, storyLinkRedirect } from "@/lib/instagram-stories/short-link"
import { getAppBaseUrl } from "@/lib/studio-links"

// One class of a story with several ("thecurrent.app/s/k7q2mx/2" is its second class), as sent in
// the reply DM. Opens the booking page on that class; after the class, the timetable.

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string; position: string }> }) {
  const { code, position: rawPosition } = await params
  const position = parseStoryClassPosition(rawPosition)
  const story = await findStoryByShortCode(code)
  if (!story || !position || position > story.classIds.length) return plainLinkResponse("This booking link is not valid.", 404)

  const classSessionId = story.classIds[position - 1]
  const saved = storyDesignClasses(story.post.design as unknown as StoryDesign, { classSessionId: story.post.classSessionId, startTime: story.post.classStartTime })
  const startIso = saved.find((item) => item.classSessionId === classSessionId)?.startTime ?? (position === 1 ? story.post.classStartTime.toISOString() : null)
  const target = new URL(
    storyClassBookingPath({ subdomain: story.subdomain, studioId: story.post.studioId, classSessionId, startTime: startIso ? new Date(startIso) : null }),
    getAppBaseUrl(request.nextUrl.origin)
  )
  await countStoryLinkOpen(request, story.post.id)
  return storyLinkRedirect(target)
}
