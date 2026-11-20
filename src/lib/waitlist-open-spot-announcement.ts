import { db } from "@/lib/db"
import { sendWaitlistNotificationEmail } from "@/lib/email"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { processWaitlistQueue } from "@/lib/waitlist"

// Tells the waiting list that a spot has opened after staff remove someone from a
// class, the same way a customer's own cancellation does. Never throws: the
// cancellation is already saved, so a notification problem must not look like a failure.
export async function announceOpenSpotToWaitlist(args: {
  studioId: string
  classSessionId: string
  requestOrigin?: string | null
}) {
  try {
    const studio = await db.studio.findUnique({
      where: { id: args.studioId },
      select: { id: true, name: true, subdomain: true },
    })
    if (!studio) return 0

    const { notified } = await processWaitlistQueue(db, {
      classSessionId: args.classSessionId,
      studioId: studio.id,
    })

    await Promise.all(
      notified.map((entry) =>
        sendWaitlistNotificationEmail({
          studioId: studio.id,
          studioName: studio.name,
          clientId: entry.client.id,
          clientEmail: entry.client.email,
          clientPhone: entry.client.phone,
          clientName: entry.client.firstName,
          className: entry.classSession.classType.name,
          teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
          locationName: entry.classSession.location.name,
          startTime: entry.classSession.startTime,
          timeZone: entry.classSession.timezone || entry.classSession.location.timezone || undefined,
          position: entry.position,
          claimUrl: buildWaitlistClaimUrl({
            subdomain: studio.subdomain,
            waitlistId: entry.id,
            requestOrigin: args.requestOrigin,
          }),
          expiresAt: entry.expiresAt,
          classSessionId: entry.classSession.id,
        })
      )
    )

    return notified.length
  } catch (error) {
    console.error("Failed to announce an open spot to the waitlist:", error)
    return 0
  }
}
