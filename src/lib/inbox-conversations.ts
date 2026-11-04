import { db } from "@/lib/db"
import { Prisma } from "@prisma/client"

type InboxConversationFilters = {
  studioId: string
  clientIds?: string[]
  /** Newest conversations only. Left out, every conversation is returned. */
  limit?: number
}

export type InboxConversationSummary = {
  clientId: string
  clientName: string
  clientEmail: string
  clientPhone: string | null
  client: {
    id: string
    firstName: string
    lastName: string
    email: string
    phone: string | null
  } | null
  messageCount: number
  unreadCount: number
  lastMessage: {
    id: string
    direction: "INBOUND" | "OUTBOUND"
    channel: "CHAT" | "EMAIL" | "SMS"
    subject?: string | null
    body: string
    createdAt: string
    sentAt?: string | null
  } | null
}

export async function loadInboxConversationSummaries(
  filters: InboxConversationFilters
): Promise<InboxConversationSummary[]> {
  const clientFilter = filters.clientIds?.length
    ? Prisma.sql`AND m."clientId" IN (${Prisma.join(filters.clientIds)})`
    : Prisma.empty
  const limitClause = filters.limit && filters.limit > 0
    ? Prisma.sql`LIMIT ${Math.floor(filters.limit)}`
    : Prisma.empty

  type ConversationRow = {
    clientId: string
    clientFirstName: string
    clientLastName: string
    clientEmail: string
    clientPhone: string | null
    messageCount: bigint | number
    unreadCount: bigint | number
    lastMessageId: string
    lastMessageDirection: "INBOUND" | "OUTBOUND"
    lastMessageChannel: "CHAT" | "EMAIL" | "SMS"
    lastMessageSubject: string | null
    lastMessageBody: string
    lastMessageCreatedAt: Date
    lastMessageSentAt: Date | null
  }

  const rows = await db.$queryRaw<ConversationRow[]>(Prisma.sql`
    WITH summary AS (
      SELECT
        m."clientId",
        COUNT(*) AS "messageCount",
        COUNT(*) FILTER (WHERE m."direction" = 'INBOUND'::"MessageDirection" AND m."openedAt" IS NULL) AS "unreadCount",
        MAX(m."createdAt") AS "latestCreatedAt"
      FROM "Message" m
      WHERE m."studioId" = ${filters.studioId}
        AND m."clientId" IS NOT NULL
        ${clientFilter}
      GROUP BY m."clientId"
    ),
    latest AS (
      SELECT DISTINCT ON (m."clientId")
        m."clientId",
        m.id,
        m.direction,
        m.channel,
        m.subject,
        m.body,
        m."createdAt",
        m."sentAt"
      FROM "Message" m
      WHERE m."studioId" = ${filters.studioId}
        AND m."clientId" IS NOT NULL
        ${clientFilter}
      ORDER BY m."clientId", m."createdAt" DESC, m.id DESC
    )
    SELECT
      c.id AS "clientId",
      c."firstName" AS "clientFirstName",
      c."lastName" AS "clientLastName",
      c.email AS "clientEmail",
      c.phone AS "clientPhone",
      summary."messageCount",
      summary."unreadCount",
      latest.id AS "lastMessageId",
      latest.direction AS "lastMessageDirection",
      latest.channel AS "lastMessageChannel",
      latest.subject AS "lastMessageSubject",
      latest.body AS "lastMessageBody",
      latest."createdAt" AS "lastMessageCreatedAt",
      latest."sentAt" AS "lastMessageSentAt"
    FROM summary
    INNER JOIN latest ON latest."clientId" = summary."clientId"
    INNER JOIN "Client" c ON c.id = summary."clientId" AND c."studioId" = ${filters.studioId}
    ORDER BY summary."latestCreatedAt" DESC, c."firstName" ASC, c."lastName" ASC
    ${limitClause}
  `)

  return rows.map((row) => ({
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
      id: row.lastMessageId,
      direction: row.lastMessageDirection,
      channel: row.lastMessageChannel,
      subject: row.lastMessageSubject,
      body: row.lastMessageBody,
      createdAt: row.lastMessageCreatedAt.toISOString(),
      sentAt: row.lastMessageSentAt?.toISOString() ?? null,
    },
  }))
}

export async function markInboundMessagesOpened(filters: InboxConversationFilters & { clientId: string }) {
  return db.message.updateMany({
    where: {
      studioId: filters.studioId,
      clientId: filters.clientId,
      direction: "INBOUND",
      openedAt: null,
    },
    data: {
      openedAt: new Date(),
    },
  })
}
