import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { isMissingInboxFollowUpTable, loadInboxTeam } from "@/lib/inbox-follow-up"
import {
  type InboxWaitingTag,
  type InboxWaitingRowInput,
  buildInboxWaitingBoard,
} from "@/lib/inbox-waiting-board-logic"

// Loads the "Waiting for a reply" board for the studio inbox. Who is waiting follows the inbox
// follow-up rules exactly (resolveInboxFollowUp in inbox-follow-up-logic.ts):
//   - a studio reply is a one-to-one chat from chat@…, the reply record kept by the one-to-one
//     send routes (InboxConversation.lastReplyAt) or a "Replied outside CURRENT" note;
//   - marking a conversation "waiting on customer" or "done" also settles what came before;
//   - a customer is waiting when they wrote after the latest of those.
//
// Speed: it starts from customer messages only (index Message(studioId, direction, createdAt)),
// and every other lookup is per waiting customer on an existing index
// (Message(studioId, clientId, createdAt), InboxConversation(studioId, clientId),
// InboxConversationNote(studioId, clientId, createdAt), Booking(studioId, clientId)). Previews
// are loaded only for the page on screen. No new tables or indexes are needed.

const PREVIEW_LENGTH = 200
const TAG_TEXT_MESSAGES = 5
const TAG_TEXT_LENGTH = 500

export function isInboxWaitingBoardEnabled(studioId: string) {
  return isStudioFeatureOn(studioId, "staff.inboxWaitingBoard")
}

type WaitingRow = {
  clientId: string
  waitingSince: Date
  reopened: boolean
  assignedToUserId: string | null
  hasBooked: boolean
  locationId: string | null
  unansweredText: string | null
}

function waitingQuery(studioId: string, withFollowUpTables: boolean) {
  const stateJoins = withFollowUpTables
    ? Prisma.sql`
      LEFT JOIN "InboxConversation" ic ON ic."studioId" = ${studioId} AND ic."clientId" = li."clientId"
      LEFT JOIN LATERAL (
        SELECT MAX(n."createdAt") AS at
        FROM "InboxConversationNote" n
        WHERE n."studioId" = ${studioId} AND n."clientId" = li."clientId"
      ) notes ON true`
    : Prisma.empty
  const settledAt = withFollowUpTables
    ? Prisma.sql`GREATEST(
        chat.at,
        notes.at,
        ic."lastReplyAt",
        CASE WHEN ic."statusChangedAt" IS NOT NULL AND ic."status" IN ('waiting', 'done') THEN ic."statusChangedAt" END
      )`
    : Prisma.sql`chat.at`
  const stateColumns = withFollowUpTables
    ? Prisma.sql`
        ic."assignedToUserId",
        (ic."statusChangedAt" IS NOT NULL AND ic."status" IN ('waiting', 'done') AND li."lastIn" > ic."statusChangedAt") AS "reopened"`
    : Prisma.sql`NULL::text AS "assignedToUserId", false AS "reopened"`

  return Prisma.sql`
    WITH last_in AS (
      SELECT m."clientId", MAX(m."createdAt") AS "lastIn"
      FROM "Message" m
      WHERE m."studioId" = ${studioId}
        AND m."direction" = 'INBOUND'::"MessageDirection"
        AND m."clientId" IS NOT NULL
      GROUP BY m."clientId"
    ),
    settled AS (
      SELECT
        li."clientId",
        li."lastIn",
        ${settledAt} AS "settledAt",
        ${stateColumns}
      FROM last_in li
      INNER JOIN "Client" c ON c.id = li."clientId" AND c."studioId" = ${studioId}
      LEFT JOIN LATERAL (
        SELECT MAX(m."createdAt") AS at
        FROM "Message" m
        WHERE m."studioId" = ${studioId}
          AND m."clientId" = li."clientId"
          AND m."direction" = 'OUTBOUND'::"MessageDirection"
          AND m."campaignId" IS NULL
          AND m."automationId" IS NULL
          AND m."channel" = 'CHAT'::"MessageChannel"
          AND m."fromAddress" LIKE 'chat@%'
      ) chat ON true
      ${stateJoins}
    ),
    waiting AS (
      SELECT * FROM settled s WHERE s."settledAt" IS NULL OR s."lastIn" > s."settledAt"
    )
    SELECT
      w."clientId",
      w."assignedToUserId",
      w."reopened",
      unanswered."waitingSince",
      unanswered."text" AS "unansweredText",
      latest_booking."locationId",
      (latest_booking."locationId" IS NOT NULL) AS "hasBooked"
    FROM waiting w
    LEFT JOIN LATERAL (
      SELECT
        MIN(u."createdAt") AS "waitingSince",
        STRING_AGG(u."text", ' ') FILTER (WHERE u.position <= ${Prisma.raw(String(TAG_TEXT_MESSAGES))}) AS "text"
      FROM (
        SELECT
          m."createdAt",
          COALESCE(m."subject", '') || ' ' || LEFT(m."body", ${Prisma.raw(String(TAG_TEXT_LENGTH))}) AS "text",
          ROW_NUMBER() OVER (ORDER BY m."createdAt" DESC) AS position
        FROM "Message" m
        WHERE m."studioId" = ${studioId}
          AND m."clientId" = w."clientId"
          AND m."direction" = 'INBOUND'::"MessageDirection"
          AND (w."settledAt" IS NULL OR m."createdAt" > w."settledAt")
      ) u
    ) unanswered ON true
    LEFT JOIN LATERAL (
      SELECT cs."locationId"
      FROM "Booking" b
      INNER JOIN "ClassSession" cs ON cs.id = b."classSessionId"
      WHERE b."studioId" = ${studioId}
        AND b."clientId" = w."clientId"
        AND b."status" IN ('CONFIRMED'::"BookingStatus", 'COMPLETED'::"BookingStatus", 'NO_SHOW'::"BookingStatus")
      ORDER BY cs."startTime" DESC
      LIMIT 1
    ) latest_booking ON true
  `
}

type PreviewRow = {
  clientId: string
  firstName: string
  lastName: string
  email: string
  messageId: string
  channel: "CHAT" | "EMAIL" | "SMS"
  subject: string | null
  body: string
  createdAt: Date
}

async function loadPreviews(studioId: string, clientIds: string[]) {
  if (clientIds.length === 0) return new Map<string, PreviewRow>()
  const rows = await db.$queryRaw<PreviewRow[]>(Prisma.sql`
    SELECT
      c.id AS "clientId",
      c."firstName",
      c."lastName",
      c.email,
      latest.id AS "messageId",
      latest."channel",
      latest."subject",
      latest."body",
      latest."createdAt"
    FROM "Client" c
    INNER JOIN LATERAL (
      SELECT m.id, m."channel", m."subject", LEFT(m."body", ${Prisma.raw(String(PREVIEW_LENGTH))}) AS "body", m."createdAt"
      FROM "Message" m
      WHERE m."studioId" = ${studioId}
        AND m."clientId" = c.id
        AND m."direction" = 'INBOUND'::"MessageDirection"
      ORDER BY m."createdAt" DESC, m.id DESC
      LIMIT 1
    ) latest ON true
    WHERE c."studioId" = ${studioId}
      AND c.id IN (${Prisma.join(clientIds)})
  `)
  return new Map(rows.map((row) => [row.clientId, row]))
}

export type InboxWaitingBoardItem = {
  clientId: string
  clientName: string
  clientEmail: string
  waitingSince: string
  tags: InboxWaitingTag[]
  assignedTo: { id: string; name: string } | null
  location: { id: string; name: string } | null
  preview: { channel: "CHAT" | "EMAIL" | "SMS"; subject: string | null; body: string; createdAt: string } | null
}

export type InboxWaitingBoard = {
  total: number
  totalInLocation: number
  matching: number
  tagCounts: Record<InboxWaitingTag, number>
  locations: Array<{ id: string; name: string; count: number }>
  items: InboxWaitingBoardItem[]
  nextCursor: string | null
  schemaReady: boolean
}

export async function loadInboxWaitingBoard(input: {
  studioId: string
  viewerUserId: string | null
  tag: InboxWaitingTag | null
  locationId: string | null
  cursor: number
  now?: Date
}): Promise<InboxWaitingBoard> {
  const { studioId } = input
  let rows: WaitingRow[]
  let schemaReady = true
  try {
    rows = await db.$queryRaw<WaitingRow[]>(waitingQuery(studioId, true))
  } catch (error) {
    if (!isMissingInboxFollowUpTable(error)) throw error
    schemaReady = false
    rows = await db.$queryRaw<WaitingRow[]>(waitingQuery(studioId, false))
  }

  const inputs: InboxWaitingRowInput[] = rows
    .filter((row) => row.waitingSince)
    .map((row) => ({
      clientId: row.clientId,
      waitingSince: new Date(row.waitingSince),
      reopened: Boolean(row.reopened),
      assignedToUserId: row.assignedToUserId,
      hasBooked: Boolean(row.hasBooked),
      unansweredText: row.unansweredText ?? "",
      locationId: row.locationId,
    }))

  const board = buildInboxWaitingBoard(inputs, {
    now: input.now ?? new Date(),
    viewerUserId: input.viewerUserId,
    tag: input.tag,
    locationId: input.locationId,
    cursor: input.cursor,
  })

  const [previews, team, locations] = await Promise.all([
    loadPreviews(studioId, board.page.map((row) => row.clientId)),
    loadInboxTeam(studioId),
    db.location.findMany({
      where: { studioId },
      select: { id: true, name: true, isActive: true },
      orderBy: { name: "asc" },
    }),
  ])
  const teamNames = new Map(team.map((member) => [member.id, member.name]))
  const locationNames = new Map(locations.map((location) => [location.id, location.name]))

  const items: InboxWaitingBoardItem[] = board.page.flatMap((row) => {
    const preview = previews.get(row.clientId)
    if (!preview) return []
    return [
      {
        clientId: row.clientId,
        clientName: `${preview.firstName} ${preview.lastName}`.trim() || preview.email,
        clientEmail: preview.email,
        waitingSince: row.waitingSince.toISOString(),
        tags: row.tags,
        assignedTo: row.assignedToUserId
          ? { id: row.assignedToUserId, name: teamNames.get(row.assignedToUserId) ?? "Former team member" }
          : null,
        location: row.locationId ? { id: row.locationId, name: locationNames.get(row.locationId) ?? "Other location" } : null,
        preview: {
          channel: preview.channel,
          subject: preview.subject,
          body: preview.body,
          createdAt: preview.createdAt.toISOString(),
        },
      },
    ]
  })

  return {
    total: board.total,
    totalInLocation: board.totalInLocation,
    matching: board.matching,
    tagCounts: board.tagCounts,
    // Every active location, plus any inactive one a waiting customer last booked at.
    locations: locations
      .filter((location) => location.isActive || board.locationCounts.has(location.id))
      .map((location) => ({ id: location.id, name: location.name, count: board.locationCounts.get(location.id) ?? 0 })),
    items,
    nextCursor: board.nextCursor,
    schemaReady,
  }
}
