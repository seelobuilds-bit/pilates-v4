// App notifications (Marketing > App notifications): what a studio owner may send to members'
// phones, and how often. No database and no studio login here, so it can be tested on its own.

export const ANNOUNCEMENT_TITLE_MAX = 50
export const ANNOUNCEMENT_BODY_MAX = 170
/** A phone that buzzes too often gets its notifications switched off: at most this many a day. */
export const ANNOUNCEMENTS_PER_DAY = 3
/** The same words again within this time is a double tap, not a second announcement. */
export const ANNOUNCEMENT_REPEAT_MINUTES = 10

export const ANNOUNCEMENT_PUSH_TYPE = "studio_announcement"
/** The choice on the member's phone that announcements obey ("Studio announcements" in the apps). */
export const ANNOUNCEMENT_PUSH_CATEGORY = "SYSTEM" as const
export const ANNOUNCEMENTS_SCHEMA_PENDING_MESSAGE = "App notifications need a database update before they can be used. Please contact CURRENT."

export class AnnouncementInputError extends Error {}

function cleanLine(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
}

/** The title and message as they will be sent, or a plain reason why not. */
export function parseAnnouncementForm(input: unknown) {
  const form = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  const title = cleanLine(form.title)
  const body = cleanLine(form.body)
  if (!title) throw new AnnouncementInputError("Add a title.")
  if (!body) throw new AnnouncementInputError("Add a message.")
  if (title.length > ANNOUNCEMENT_TITLE_MAX) throw new AnnouncementInputError(`Keep the title to ${ANNOUNCEMENT_TITLE_MAX} characters.`)
  if (body.length > ANNOUNCEMENT_BODY_MAX) throw new AnnouncementInputError(`Keep the message to ${ANNOUNCEMENT_BODY_MAX} characters.`)
  return { title, body }
}

/** Why this announcement can't go out right now (too many today, or the same one twice), or null. */
export function announcementSendBlock(input: {
  title: string
  body: string
  /** The studio's announcements from the last 24 hours. */
  recent: ReadonlyArray<{ title: string; body: string; createdAt: Date }>
  now?: Date
}) {
  const now = input.now ?? new Date()
  const dayAgo = now.getTime() - 24 * 60 * 60 * 1000
  const today = input.recent.filter((item) => item.createdAt.getTime() > dayAgo)
  const repeatSince = now.getTime() - ANNOUNCEMENT_REPEAT_MINUTES * 60 * 1000
  if (today.some((item) => item.createdAt.getTime() > repeatSince && item.title === input.title && item.body === input.body)) {
    return "This announcement has just been sent. It won't be sent twice."
  }
  if (today.length >= ANNOUNCEMENTS_PER_DAY) {
    return `You've sent ${ANNOUNCEMENTS_PER_DAY} announcements in the last 24 hours. That's the most a studio can send in a day, so members keep their notifications switched on.`
  }
  return null
}

// Kept in step with parseApnsPushToken in apns.ts (this file stays free of server code).
const IPHONE_TOKEN_SHAPE = /^apns:(sandbox|production):[A-Za-z0-9][A-Za-z0-9.-]{2,154}:[0-9a-f]{64,200}$/

export type AnnouncementReach = { members: number; phones: number; iphones: number; androidPhones: number; iphonesReady: boolean }

/** Counts who an announcement would reach from the members' registered phones. */
export function summarizeAnnouncementReach(
  devices: ReadonlyArray<{ clientId: string | null; expoPushToken: string }>,
  iphonesReady: boolean
): AnnouncementReach {
  const isIphone = (token: string) => token.startsWith("apns:")
  // A broken iPhone string is never sent to, so it isn't promised either.
  const reachable = devices.filter((device) => (isIphone(device.expoPushToken) ? iphonesReady && IPHONE_TOKEN_SHAPE.test(device.expoPushToken) : true))
  const iphones = reachable.filter((device) => isIphone(device.expoPushToken)).length
  return {
    members: new Set(reachable.map((device) => device.clientId).filter(Boolean)).size,
    phones: reachable.length,
    iphones,
    androidPhones: reachable.length - iphones,
    iphonesReady,
  }
}
