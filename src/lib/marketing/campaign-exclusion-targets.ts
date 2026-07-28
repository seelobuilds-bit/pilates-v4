import { db } from "@/lib/db"

export function normalizeCampaignExclusionIds(input: unknown) {
  const values = Array.isArray(input) ? input : []
  return [...new Set(
    values
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean)
  )]
}

export async function resolveCampaignExclusionsForStudio(input: {
  studioId: string
  channel: "EMAIL" | "SMS"
  excludedCampaignIds: string[]
  campaignId?: string
}) {
  if (input.excludedCampaignIds.length === 0) return []

  return db.campaign.findMany({
    where: {
      studioId: input.studioId,
      channel: input.channel,
      id: {
        in: input.excludedCampaignIds,
        ...(input.campaignId ? { not: input.campaignId } : {}),
      },
    },
    select: {
      id: true,
      name: true,
      channel: true,
      status: true,
      totalRecipients: true,
      sentAt: true,
      createdAt: true,
    },
  })
}
