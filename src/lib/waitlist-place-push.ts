import { sendMobilePushNotification } from "@/lib/mobile-push"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import {
  WAITLIST_PLACE_PUSH_CATEGORY,
  WAITLIST_PLACE_PUSH_FEATURE,
  buildWaitlistPlacePush,
} from "@/lib/waitlist-place-push-logic"

/**
 * Tells one member on a waiting list, on their phone, that a place has opened. Only members who
 * have the app, are still active and have left "Bookings" notifications on get it; the studio can
 * switch it off. Never throws: the email and text must go out whatever happens here.
 */
export async function sendWaitlistPlacePush(params: {
  studioId: string
  clientId: string | null | undefined
  className: string
  startTime: Date
  timeZone: string
  classSessionId?: string | null
}) {
  try {
    if (!params.clientId) return { attempted: 0, sent: 0 }
    if (!(await isStudioFeatureOn(params.studioId, WAITLIST_PLACE_PUSH_FEATURE))) return { attempted: 0, sent: 0 }

    const push = buildWaitlistPlacePush(params)
    const result = await sendMobilePushNotification({
      studioId: params.studioId,
      clientIds: [params.clientId],
      roles: ["CLIENT"],
      category: WAITLIST_PLACE_PUSH_CATEGORY,
      activeClientsOnly: true,
      title: push.title,
      body: push.body,
      data: push.data,
    })
    return { attempted: result.attempted, sent: result.sent }
  } catch (error) {
    console.error("Failed to send waitlist place notification to the app:", error)
    return { attempted: 0, sent: 0 }
  }
}
