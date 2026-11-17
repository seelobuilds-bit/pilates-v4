import { Prisma } from "@prisma/client"
import { isApnsConfigured } from "./apns"
import {
  ANNOUNCEMENT_PUSH_CATEGORY,
  ANNOUNCEMENT_PUSH_TYPE,
  announcementSendBlock,
  summarizeAnnouncementReach,
} from "./announcements-logic"
import { db } from "./db"
import { sendMobilePushNotification } from "./mobile-push"

// Server side of Marketing > App notifications. The table comes from
// prisma/sql/add_studio_announcements.sql; until that has run the page says so and sends nothing.

export function isMissingAnnouncementTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

/**
 * Members' phones an announcement would reach right now: active members with the app, who haven't
 * switched "Studio announcements" off in the app (the SYSTEM choice on the phone).
 */
export async function loadAnnouncementReach(studioId: string) {
  const devices = await db.mobilePushDevice.findMany({
    where: { studioId, isEnabled: true, role: "CLIENT", client: { isActive: true }, notificationCategories: { has: ANNOUNCEMENT_PUSH_CATEGORY } },
    select: { clientId: true, expoPushToken: true },
  })
  return summarizeAnnouncementReach(devices, isApnsConfigured())
}

export async function loadRecentAnnouncements(studioId: string, take = 20) {
  const rows = await db.studioAnnouncement.findMany({
    where: { studioId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, title: true, body: true, attempted: true, sent: true, failed: true, createdAt: true },
  })
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))
}

/**
 * Sends one announcement to every active member's phone that has the studio's app with
 * notifications and "Studio announcements" on. The limit check and the new row happen together
 * under a lock for the studio, so two sends arriving at once can't both get through.
 */
export async function sendStudioAnnouncement(input: { studioId: string; userId: string | null; title: string; body: string; now?: Date }) {
  const now = input.now ?? new Date()
  const claimed = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`studio-announcement:${input.studioId}`}))`
    const recent = await tx.studioAnnouncement.findMany({
      where: { studioId: input.studioId, createdAt: { gt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
      select: { title: true, body: true, createdAt: true },
    })
    const blocked = announcementSendBlock({ title: input.title, body: input.body, recent, now })
    if (blocked) return { blocked }
    const row = await tx.studioAnnouncement.create({
      data: { studioId: input.studioId, createdById: input.userId, title: input.title, body: input.body },
      select: { id: true },
    })
    return { id: row.id }
  })
  if ("blocked" in claimed) return { blocked: claimed.blocked }
  const announcement = { id: claimed.id }

  const result = await sendMobilePushNotification({
    studioId: input.studioId,
    roles: ["CLIENT"],
    category: ANNOUNCEMENT_PUSH_CATEGORY,
    activeClientsOnly: true,
    waitForIphones: true,
    title: input.title,
    body: input.body,
    data: { type: ANNOUNCEMENT_PUSH_TYPE, announcementId: announcement.id },
  }).catch((error) => {
    console.error("Failed to send studio announcement:", error)
    return { attempted: 0, sent: 0, failed: 0, disabled: 0 }
  })
  await db.studioAnnouncement
    .update({ where: { id: announcement.id }, data: { attempted: result.attempted, sent: result.sent, failed: result.failed } })
    .catch((error) => console.error("Failed to record studio announcement result:", error))
  return { announcementId: announcement.id, attempted: result.attempted, sent: result.sent, failed: result.failed }
}
