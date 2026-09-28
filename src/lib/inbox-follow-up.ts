import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import {
  type InboxFollowUp,
  type InboxFollowUpStatus,
  type InboxOutsideReplyMethod,
  resolveInboxFollowUp,
} from "@/lib/inbox-follow-up-logic"

// Loads and saves the studio inbox follow-up tools (RRF-042). The rules live in
// inbox-follow-up-logic.ts; this file only reads and writes the database.

const PREVIEW_LENGTH = 280

export class InboxFollowUpSchemaPendingError extends Error {
  status = 409
  constructor() {
    super("The inbox update has not been applied to the database yet, so this cannot be saved. Please try again later.")
  }
}

let warnedMissingTables = false

export function isMissingInboxFollowUpTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  // Raw queries report a missing table as Postgres error 42P01 (undefined_table).
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

function warnMissingTables() {
  if (warnedMissingTables) return
  warnedMissingTables = true
  console.warn("Inbox follow-up tables are missing; showing replies from messages only. Apply prisma/sql/add_inbox_follow_up.sql.")
}

export function isInboxFollowUpEnabled(studioId: string) {
  return isStudioFeatureOn(studioId, "staff.inboxFollowUp")
}

// SQL twin of isStudioTypedMessage() in inbox-follow-up-logic.ts: one-to-one chat only.
// Emails and texts count through InboxConversation.lastReplyAt (recordInboxStaffReply).
const STUDIO_TYPED_MESSAGE_SQL = Prisma.sql`(
  m."direction" = 'OUTBOUND'::"MessageDirection"
  AND m."campaignId" IS NULL
  AND m."automationId" IS NULL
  AND m."channel" = 'CHAT'::"MessageChannel"
  AND m."fromAddress" LIKE 'chat@%'
)`

type FollowUpConversationRow = {
  clientId: string
  clientFirstName: string
  clientLastName: string
  clientEmail: string
  clientPhone: string | null
  messageCount: bigint | number
  unreadCount: bigint | number
  latestAt: Date
  conversationAt: Date | null
  lastStudioMessageAt: Date | null
  customerTimes: Date[] | null
  previewId: string
  previewDirection: "INBOUND" | "OUTBOUND"
  previewChannel: "CHAT" | "EMAIL" | "SMS"
  previewSubject: string | null
  previewBody: string
  previewCreatedAt: Date
  previewSentAt: Date | null
  status: string | null
  statusChangedAt: Date | null
  lastReplyAt: Date | null
  assignedToUserId: string | null
  lastOutsideReplyAt: Date | null
}

function conversationQuery(studioId: string, withFollowUpTables: boolean) {
  const stateColumns = withFollowUpTables
    ? Prisma.sql`ic."status", ic."statusChangedAt", ic."lastReplyAt", ic."assignedToUserId", notes."lastOutsideReplyAt"`
    : Prisma.sql`NULL::text AS "status", NULL::timestamp AS "statusChangedAt", NULL::timestamp AS "lastReplyAt", NULL::text AS "assignedToUserId", NULL::timestamp AS "lastOutsideReplyAt"`
  const stateJoins = withFollowUpTables
    ? Prisma.sql`
      LEFT JOIN "InboxConversation" ic ON ic."studioId" = ${studioId} AND ic."clientId" = summary."clientId"
      LEFT JOIN (
        SELECT n."clientId", MAX(n."createdAt") AS "lastOutsideReplyAt"
        FROM "InboxConversationNote" n
        WHERE n."studioId" = ${studioId}
        GROUP BY n."clientId"
      ) notes ON notes."clientId" = summary."clientId"`
    : Prisma.empty
  const activityOrder = withFollowUpTables
    ? Prisma.sql`GREATEST(summary."conversationAt", notes."lastOutsideReplyAt")`
    : Prisma.sql`summary."conversationAt"`

  return Prisma.sql`
    WITH summary AS (
      SELECT
        m."clientId",
        COUNT(*) AS "messageCount",
        COUNT(*) FILTER (WHERE m."direction" = 'INBOUND'::"MessageDirection" AND m."openedAt" IS NULL) AS "unreadCount",
        MAX(m."createdAt") AS "latestAt",
        MAX(m."createdAt") FILTER (WHERE m."campaignId" IS NULL AND m."automationId" IS NULL) AS "conversationAt",
        MAX(m."createdAt") FILTER (WHERE ${STUDIO_TYPED_MESSAGE_SQL}) AS "lastStudioMessageAt",
        ARRAY_AGG(m."createdAt" ORDER BY m."createdAt" DESC) FILTER (WHERE m."direction" = 'INBOUND'::"MessageDirection") AS "customerTimes"
      FROM "Message" m
      WHERE m."studioId" = ${studioId}
        AND m."clientId" IS NOT NULL
      GROUP BY m."clientId"
    ),
    preview AS (
      SELECT DISTINCT ON (m."clientId")
        m."clientId",
        m.id,
        m."direction",
        m."channel",
        m."subject",
        LEFT(m."body", ${Prisma.raw(String(PREVIEW_LENGTH))}) AS "body",
        m."createdAt",
        m."sentAt"
      FROM "Message" m
      WHERE m."studioId" = ${studioId}
        AND m."clientId" IS NOT NULL
      ORDER BY m."clientId", (m."campaignId" IS NULL AND m."automationId" IS NULL) DESC, m."createdAt" DESC, m.id DESC
    )
    SELECT
      c.id AS "clientId",
      c."firstName" AS "clientFirstName",
      c."lastName" AS "clientLastName",
      c.email AS "clientEmail",
      c.phone AS "clientPhone",
      summary."messageCount",
      summary."unreadCount",
      summary."latestAt",
      summary."conversationAt",
      summary."lastStudioMessageAt",
      summary."customerTimes",
      preview.id AS "previewId",
      preview."direction" AS "previewDirection",
      preview."channel" AS "previewChannel",
      preview."subject" AS "previewSubject",
      preview."body" AS "previewBody",
      preview."createdAt" AS "previewCreatedAt",
      preview."sentAt" AS "previewSentAt",
      ${stateColumns}
    FROM summary
    INNER JOIN preview ON preview."clientId" = summary."clientId"
    INNER JOIN "Client" c ON c.id = summary."clientId" AND c."studioId" = ${studioId}
    ${stateJoins}
    ORDER BY ${activityOrder} DESC NULLS LAST, summary."latestAt" DESC, c."firstName" ASC, c."lastName" ASC
  `
}

export type InboxFollowUpConversation = {
  clientId: string
  clientName: string
  clientEmail: string
  clientPhone: string | null
  client: { id: string; firstName: string; lastName: string; email: string; phone: string | null }
  messageCount: number
  unreadCount: number
  lastMessage: {
    id: string
    direction: "INBOUND" | "OUTBOUND"
    channel: "CHAT" | "EMAIL" | "SMS"
    subject: string | null
    body: string
    createdAt: string
    sentAt: string | null
  }
  followUp: {
    needsReply: boolean
    waitingSince: string | null
    lastCustomerMessageAt: string | null
    lastStudioReplyAt: string | null
    status: InboxFollowUpStatus | null
    reopened: boolean
    assignedTo: { id: string; name: string } | null
  }
}

function iso(date: Date | null) {
  return date ? date.toISOString() : null
}

function toDate(value: Date | string | null | undefined) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function presentFollowUp(followUp: InboxFollowUp, names: Map<string, string>): InboxFollowUpConversation["followUp"] {
  return {
    needsReply: followUp.needsReply,
    waitingSince: iso(followUp.waitingSince),
    lastCustomerMessageAt: iso(followUp.lastCustomerMessageAt),
    lastStudioReplyAt: iso(followUp.lastStudioReplyAt),
    status: followUp.status,
    reopened: followUp.reopened,
    assignedTo: followUp.assignedToUserId
      ? { id: followUp.assignedToUserId, name: names.get(followUp.assignedToUserId) ?? "Former team member" }
      : null,
  }
}

export type InboxTeamMember = { id: string; name: string; role: "Owner" | "Teacher" }

function fullName(user: { firstName: string; lastName: string }) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || "Team member"
}

/** The owner and active teachers: the people a conversation can be handed to. */
export async function loadInboxTeam(studioId: string): Promise<InboxTeamMember[]> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      owner: { select: { id: true, firstName: true, lastName: true } },
      teachers: {
        where: { isActive: true },
        select: { user: { select: { id: true, firstName: true, lastName: true } } },
      },
    },
  })
  if (!studio) return []
  const team: InboxTeamMember[] = [{ id: studio.owner.id, name: fullName(studio.owner), role: "Owner" }]
  const teachers = studio.teachers
    .map((teacher) => ({ id: teacher.user.id, name: fullName(teacher.user), role: "Teacher" as const }))
    .filter((teacher) => teacher.id !== studio.owner.id)
    .sort((a, b) => a.name.localeCompare(b.name))
  return [...team, ...teachers]
}

async function loadUserNames(userIds: readonly string[], team: readonly InboxTeamMember[]) {
  const names = new Map(team.map((member) => [member.id, member.name]))
  const missing = [...new Set(userIds)].filter((id) => id && !names.has(id))
  if (missing.length > 0) {
    const users = await db.user.findMany({
      where: { id: { in: missing } },
      select: { id: true, firstName: true, lastName: true, role: true },
    })
    for (const user of users) names.set(user.id, user.role === "HQ_ADMIN" ? "CURRENT" : fullName(user))
  }
  return names
}

export async function loadInboxFollowUpConversations(studioId: string) {
  let rows: FollowUpConversationRow[]
  let schemaReady = true
  try {
    rows = await db.$queryRaw<FollowUpConversationRow[]>(conversationQuery(studioId, true))
  } catch (error) {
    if (!isMissingInboxFollowUpTable(error)) throw error
    warnMissingTables()
    schemaReady = false
    rows = await db.$queryRaw<FollowUpConversationRow[]>(conversationQuery(studioId, false))
  }

  const team = await loadInboxTeam(studioId)
  const names = await loadUserNames(
    rows.map((row) => row.assignedToUserId).filter((id): id is string => Boolean(id)),
    team
  )

  const conversations: InboxFollowUpConversation[] = rows.map((row) => {
    const followUp = resolveInboxFollowUp({
      customerMessageTimes: (row.customerTimes || []).map(toDate).filter((date): date is Date => Boolean(date)),
      lastStudioMessageAt: toDate(row.lastStudioMessageAt),
      lastOutsideReplyAt: toDate(row.lastOutsideReplyAt),
      state: row.status
        ? {
            status: row.status,
            statusChangedAt: toDate(row.statusChangedAt),
            lastReplyAt: toDate(row.lastReplyAt),
            assignedToUserId: row.assignedToUserId,
          }
        : null,
    })
    return {
      clientId: row.clientId,
      clientName: `${row.clientFirstName} ${row.clientLastName}`.trim(),
      clientEmail: row.clientEmail,
      clientPhone: row.clientPhone,
      client: {
        id: row.clientId,
        firstName: row.clientFirstName,
        lastName: row.clientLastName,
        email: row.clientEmail,
        phone: row.clientPhone,
      },
      messageCount: Number(row.messageCount),
      unreadCount: Number(row.unreadCount),
      lastMessage: {
        id: row.previewId,
        direction: row.previewDirection,
        channel: row.previewChannel,
        subject: row.previewSubject,
        body: row.previewBody,
        createdAt: row.previewCreatedAt.toISOString(),
        sentAt: iso(row.previewSentAt),
      },
      followUp: presentFollowUp(followUp, names),
    }
  })

  return { conversations, team, schemaReady }
}

/**
 * A short fingerprint of everything the inbox list shows. The page asks for it every few
 * seconds and reloads the list only when it changes.
 */
export async function loadInboxPulse(studioId: string) {
  // Newsletters and automations are left out: sending them to thousands of customers must not
  // make every open inbox reload. They still show on the next change or Refresh.
  const [messages] = await db.$queryRaw<Array<{ latest: Date | null; total: bigint | number; unread: bigint | number }>>`
    SELECT
      MAX("createdAt") AS latest,
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE "direction" = 'INBOUND'::"MessageDirection" AND "openedAt" IS NULL) AS unread
    FROM "Message"
    WHERE "studioId" = ${studioId}
      AND "campaignId" IS NULL
      AND "automationId" IS NULL
  `
  let followUp = "none"
  try {
    const [state] = await db.$queryRaw<Array<{ stateAt: Date | null; noteAt: Date | null }>>`
      SELECT
        (SELECT MAX("updatedAt") FROM "InboxConversation" WHERE "studioId" = ${studioId}) AS "stateAt",
        (SELECT MAX("createdAt") FROM "InboxConversationNote" WHERE "studioId" = ${studioId}) AS "noteAt"
    `
    followUp = `${iso(toDate(state?.stateAt)) ?? "-"}|${iso(toDate(state?.noteAt)) ?? "-"}`
  } catch (error) {
    if (!isMissingInboxFollowUpTable(error)) throw error
    warnMissingTables()
  }
  return [iso(toDate(messages?.latest)) ?? "-", Number(messages?.total ?? 0), Number(messages?.unread ?? 0), followUp].join("|")
}

export type InboxConversationNoteView = {
  id: string
  method: string | null
  body: string
  createdByName: string | null
  createdAt: string
}

export async function loadInboxConversationNotes(studioId: string, clientId: string): Promise<InboxConversationNoteView[]> {
  try {
    // The newest 200, shown oldest first in the thread.
    const notes = await db.inboxConversationNote.findMany({
      where: { studioId, clientId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, method: true, body: true, createdByName: true, createdAt: true },
    })
    return notes.reverse().map((note) => ({ ...note, createdAt: note.createdAt.toISOString() }))
  } catch (error) {
    if (!isMissingInboxFollowUpTable(error)) throw error
    warnMissingTables()
    return []
  }
}

/**
 * Remembers that a staff member replied to this one customer. Called only by the one-to-one send
 * routes (studio inbox, teacher inbox, app), never by class-wide or bulk sends.
 */
export async function recordInboxStaffReply(input: { studioId: string; clientId: string; userId: string | null }) {
  const now = new Date()
  try {
    await db.inboxConversation.upsert({
      where: { studioId_clientId: { studioId: input.studioId, clientId: input.clientId } },
      create: { studioId: input.studioId, clientId: input.clientId, lastReplyAt: now, lastReplyById: input.userId },
      update: { lastReplyAt: now, lastReplyById: input.userId },
    })
  } catch (error) {
    if (isMissingInboxFollowUpTable(error)) {
      warnMissingTables()
      return
    }
    console.error("Failed to record inbox reply:", error)
  }
}

/**
 * Records a one-to-one reply when the studio has the inbox follow-up tools on. Safe to call after
 * a message has gone out: it never throws, so a delivered reply is never reported as failed.
 */
export async function recordInboxStaffReplyIfEnabled(input: { studioId: string; clientId: string; userId: string | null }) {
  try {
    if (!(await isInboxFollowUpEnabled(input.studioId))) return
    await recordInboxStaffReply(input)
  } catch (error) {
    console.error("Failed to record inbox reply:", error)
  }
}

export async function saveInboxConversationState(input: {
  studioId: string
  clientId: string
  actorUserId: string | null
  status?: InboxFollowUpStatus
  /** undefined leaves it unchanged, null clears it. */
  assignedToUserId?: string | null
}) {
  const now = new Date()
  const changes: Prisma.InboxConversationUncheckedUpdateInput = {}
  if (input.status) {
    changes.status = input.status
    changes.statusChangedAt = now
    changes.statusChangedById = input.actorUserId
  }
  if (input.assignedToUserId !== undefined) {
    changes.assignedToUserId = input.assignedToUserId
    changes.assignedAt = input.assignedToUserId ? now : null
    changes.assignedById = input.actorUserId
  }
  try {
    await db.inboxConversation.upsert({
      where: { studioId_clientId: { studioId: input.studioId, clientId: input.clientId } },
      create: {
        studioId: input.studioId,
        clientId: input.clientId,
        status: input.status ?? "open",
        statusChangedAt: input.status ? now : null,
        statusChangedById: input.status ? input.actorUserId : null,
        assignedToUserId: input.assignedToUserId ?? null,
        assignedAt: input.assignedToUserId ? now : null,
        assignedById: input.assignedToUserId !== undefined ? input.actorUserId : null,
      },
      update: changes,
    })
  } catch (error) {
    if (isMissingInboxFollowUpTable(error)) throw new InboxFollowUpSchemaPendingError()
    throw error
  }
}

export async function addInboxOutsideReplyNote(input: {
  studioId: string
  clientId: string
  method: InboxOutsideReplyMethod
  body: string
  createdById: string | null
  createdByName: string | null
}) {
  try {
    const note = await db.inboxConversationNote.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        kind: "replied_outside",
        method: input.method,
        body: input.body,
        createdById: input.createdById,
        createdByName: input.createdByName,
      },
      select: { id: true, method: true, body: true, createdByName: true, createdAt: true },
    })
    return { ...note, createdAt: note.createdAt.toISOString() }
  } catch (error) {
    if (isMissingInboxFollowUpTable(error)) throw new InboxFollowUpSchemaPendingError()
    throw error
  }
}
