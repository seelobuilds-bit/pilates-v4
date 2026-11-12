import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { buildEmailLinkClickKey } from "./email-link-click-key"
import { normalizeTrackedLink, type EmailLinkClickSummaryRow } from "./email-link-clicks-logic"
import { getAppBaseUrl } from "@/lib/studio-links"

export type EmailLinkClickTarget = {
  studioId: string
  messageId: string
  clientId: string | null
  campaignId: string | null
  automationId: string | null
}

/**
 * Store one tracked click. Runs outside the webhook's main transaction and
 * swallows every error: the per-link breakdown is a nice-to-have, and a missing
 * table (code deployed before the SQL) must never cost an open or a delivery.
 */
export async function recordEmailLinkClick(params: {
  emailId: string
  link: string
  clickedAt: Date
  target: EmailLinkClickTarget
}) {
  // Personal refer a friend links count as one link, without each member's code.
  const link = normalizeTrackedLink(params.link, { appBaseUrl: getAppBaseUrl() })
  if (!link) return false

  try {
    const result = await db.emailLinkClick.createMany({
      data: [
        {
          link,
          clickedAt: params.clickedAt,
          eventKey: buildEmailLinkClickKey({ emailId: params.emailId, link, clickedAt: params.clickedAt }),
          ...params.target,
        },
      ],
      skipDuplicates: true,
    })
    return result.count === 1
  } catch (error) {
    console.warn("[Email Webhook] Could not store link click:", error instanceof Error ? error.message : error)
    return false
  }
}

/** Links clicked for one campaign or automation, most people first. Empty if the table is not there yet. */
export async function loadEmailLinkClickSummary(
  scope: { campaignId: string } | { automationId: string },
  limit = 25
): Promise<EmailLinkClickSummaryRow[]> {
  const filter =
    "campaignId" in scope
      ? Prisma.sql`"campaignId" = ${scope.campaignId}`
      : Prisma.sql`"automationId" = ${scope.automationId}`

  try {
    const rows = await db.$queryRaw<Array<{ link: string; people: bigint; clicks: bigint }>>(Prisma.sql`
      SELECT link,
        COUNT(DISTINCT COALESCE("clientId", "messageId")) AS people,
        COUNT(*) AS clicks
      FROM "EmailLinkClick"
      WHERE ${filter}
      GROUP BY link
      ORDER BY people DESC, clicks DESC, link ASC
      LIMIT ${limit}
    `)
    return rows.map((row) => ({ link: row.link, people: Number(row.people), clicks: Number(row.clicks) }))
  } catch (error) {
    console.warn("[Marketing] Link click summary unavailable:", error instanceof Error ? error.message : error)
    return []
  }
}
