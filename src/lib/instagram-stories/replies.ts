import { Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { sendLiveSocialMessage } from "@/lib/social/live-messaging"
import { getAppBaseUrl } from "@/lib/studio-links"
import { storyDesignClasses, type StoryDesign } from "./design"
import { buildStoryClassLinkUrl, buildStoryShortLinkUrl, buildStudioTimetableUrl } from "./links"
import { storyGroupReplyMessage, storyReplyMessage } from "./logic"
import { storyAlternativesReplyMessage } from "./reply-offer"
import { isMissingStorySchema } from "./store"
import { loadStoryAvailability, type StoryAvailabilityPost } from "./story-availability"

// "Reply to this story to book": anyone who replies to an auto story gets one DM with the booking
// link for that exact class, or for a story with several classes, a link for each one that can
// still be booked. A class that is full, cancelled, hidden or about to start is never sent: when
// none of the story's classes can be booked, the DM suggests up to three other classes with space
// in the next week (or just the timetable). Instagram only lets the account answer someone who
// wrote first, and only within 24 hours, which a story reply always is.

type ReplyAccount = { id: string; platformUserId: string; accessToken: string }

type ReplyPost = StoryAvailabilityPost & { id: string }

/** What the DM offers, checked against live places when the reply arrives. */
export async function buildReplyContent(post: ReplyPost, design: StoryDesign, now = new Date()) {
  const baseUrl = getAppBaseUrl()
  let availability: Awaited<ReturnType<typeof loadStoryAvailability>> = null
  try {
    availability = await loadStoryAvailability({ post, baseUrl, now })
  } catch (error) {
    console.warn("[instagram-stories] Could not check places for a story reply", { postId: post.id, error: error instanceof Error ? error.message : error })
  }
  if (!availability) return buildUncheckedReplyContent(post, design, baseUrl, now)

  const open = availability.classes.filter((item) => item.state === "open")
  if (open.length === 0) {
    return storyAlternativesReplyMessage({
      reason: availability.unavailableReason ?? "unavailable",
      classCount: availability.classes.length,
      alternatives: availability.alternatives,
      timetableUrl: availability.timetableUrl,
    })
  }
  if (availability.classes.length === 1) {
    const { saved } = open[0]
    return storyReplyMessage({ className: saved.className, dateLabel: saved.dateLabel, timeLabel: saved.timeLabel, bookingUrl: buildStoryShortLinkUrl(baseUrl, post.shortCode) })
  }
  // Only the classes that can still be booked, each keeping its own /s/<code>/<n> link.
  return storyGroupReplyMessage({
    classes: open.map((item) => ({
      className: item.saved.className,
      dateLabel: item.saved.dateLabel,
      timeLabel: item.saved.timeLabel,
      startTime: new Date(item.saved.startTime),
      bookingUrl: buildStoryClassLinkUrl(baseUrl, post.shortCode, item.position),
    })),
    timetableUrl: availability.timetableUrl,
    now,
  })
}

/** The DM as it was before places were checked: only used if that live check fails. */
async function buildUncheckedReplyContent(post: ReplyPost, design: StoryDesign, baseUrl: string, now: Date) {
  const classes = storyDesignClasses(design, { classSessionId: post.classSessionId, startTime: post.classStartTime })
  if (classes.length === 1) {
    return storyReplyMessage({ className: design.className, dateLabel: design.dateLabel, timeLabel: design.timeLabel, bookingUrl: buildStoryShortLinkUrl(baseUrl, post.shortCode) })
  }
  const studio = await db.studio.findUnique({ where: { id: post.studioId }, select: { subdomain: true } })
  return storyGroupReplyMessage({
    classes: classes.map((item, index) => ({
      className: item.className,
      dateLabel: item.dateLabel,
      timeLabel: item.timeLabel,
      startTime: new Date(item.startTime),
      bookingUrl: buildStoryClassLinkUrl(baseUrl, post.shortCode, index + 1),
    })),
    timetableUrl: buildStudioTimetableUrl(baseUrl, studio?.subdomain),
    now,
  })
}

/**
 * Answers a reply to one of our stories. Returns true when the reply belonged to an auto story that
 * offers "reply to book" (so the studio's own story-reply flows are not also sent), false otherwise.
 */
export async function answerAutoStoryReply(params: {
  account: ReplyAccount
  storyId: string | null
  platformUserId: string
  platformUsername: string | null
}) {
  if (!params.storyId) return false
  let post: ReplyPost | null
  try {
    post = await db.instagramStoryPost.findFirst({
      where: { mediaId: params.storyId, status: "POSTED" },
      select: { id: true, studioId: true, shortCode: true, design: true, classStartTime: true, classSessionId: true, classSessionIds: true },
    })
  } catch (error) {
    if (isMissingStorySchema(error)) return false
    throw error
  }
  if (!post) return false
  const account = await db.socialMediaAccount.findUnique({ where: { id: params.account.id }, select: { studioId: true } })
  if (!account?.studioId || account.studioId !== post.studioId) return false
  const design = post.design as unknown as StoryDesign
  if (design?.callToAction !== "REPLY") return false

  // One answer per person per story, however many times they reply.
  try {
    await db.instagramStoryReply.create({ data: { postId: post.id, platformUserId: params.platformUserId } })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return true
    throw error
  }
  await db.instagramStoryPost.update({ where: { id: post.id }, data: { replyCount: { increment: 1 } } })

  // What was offered is kept with the sent DM below (the inbox's outbound message row).
  const content = await buildReplyContent(post, design)
  // A network failure must not fail the webhook: Meta would resend it, and the resend is dropped as a duplicate.
  const sent = await sendLiveSocialMessage({
    account: { platform: SocialPlatform.INSTAGRAM, platformUserId: params.account.platformUserId, accessToken: params.account.accessToken },
    recipientPlatformUserId: params.platformUserId,
    content,
  }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "Could not reach Instagram" }))
  await db.instagramStoryReply.update({
    where: { postId_platformUserId: { postId: post.id, platformUserId: params.platformUserId } },
    data: sent.ok ? { dmSent: true } : { dmError: sent.error.slice(0, 500) },
  })
  if (sent.ok) {
    await db.socialMediaMessage.create({
      data: {
        platform: SocialPlatform.INSTAGRAM,
        accountId: params.account.id,
        platformUserId: params.platformUserId,
        platformUsername: params.platformUsername,
        direction: "OUTBOUND",
        content,
        isRead: true,
        isAutomated: true,
        platformMessageId: sent.providerMessageId,
      },
    })
  } else {
    console.warn("[instagram-stories] Could not send the booking link to a story reply", { postId: post.id, error: sent.error })
  }
  return true
}
