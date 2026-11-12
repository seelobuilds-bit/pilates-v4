import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { recordSpecialOfferRecipientsForCampaign } from "@/lib/special-offers"
import { generateMessageReplyAddress, getStudioFromAddress } from "@/lib/email"
import {
  CAMPAIGN_CREDIT_VARIABLE_KEYS,
  extractCampaignTemplateVariableKeys,
  findUnsupportedCampaignTemplateVariables,
  REFERRAL_LINK_VARIABLE_KEY,
  type CampaignTemplateCredits,
} from "@/lib/marketing/campaign-template"
import { describeCreditsLeft } from "@/lib/marketing/credits-low"
import { getClientCreditSummaries, getClientFirstCreditExpiries } from "@/lib/location-scoped-credits"
import { formatDateInTimeZone } from "@/lib/timezone"
import {
  assignCampaignVersions,
  campaignRunsAbTest,
  campaignVersionContent,
  type CampaignVersion,
} from "@/lib/marketing/campaign-ab-test"
import { buildMarketingOptOutUrl } from "@/lib/marketing/opt-out"
import {
  canReachMarketingClient,
  marketingReachabilityWhere,
  normalizeMarketingRecipientAddress,
} from "@/lib/marketing/reachability"
import { evaluateStoredSegments } from "@/lib/segments"
import { getStudioTextReadiness, loadMarketingTextFooter, remainingStudioTextsThisMonth } from "@/lib/texts/send"
import {
  renderCampaignDelivery,
  sendCampaignDelivery,
} from "@/lib/campaign-delivery-rendering"
import { cleanAppBaseUrl } from "@/lib/studio-links"
import { getOrCreateReferralLinks, isMissingReferralTable, loadLiveReferralProgram } from "@/lib/referrals"

const MAX_CAMPAIGN_DELIVERY_ATTEMPTS = 5
const STALE_CAMPAIGN_DELIVERY_MS = 15 * 60 * 1000
const RESEND_IDEMPOTENCY_SAFETY_WINDOW_MS = 23 * 60 * 60 * 1000
const DEFAULT_CAMPAIGN_BATCH_SIZE = 25
const MAX_CAMPAIGN_BATCH_SIZE = 100
const MAX_CAMPAIGN_RECIPIENTS = 5_000
const MESSAGE_SUCCESS_STATUSES = ["SENT", "DELIVERED", "OPENED", "CLICKED"] as const
const EMAIL_IDEMPOTENCY_EXPIRED_REASON =
  "Email provider idempotency safety window expired; not retried to avoid a duplicate"

type DispatchResult =
  | { ok: true; messageId: string | null }
  | { ok: false; reason: string }

type QueueCampaignDeliveriesParams = {
  campaignId: string
  studioId: string
}

type PreviewCampaignAudienceParams = QueueCampaignDeliveriesParams

export class CampaignDeliveryError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
    this.name = "CampaignDeliveryError"
  }
}

function normalizedBatchSize(value: number | undefined, fallback = DEFAULT_CAMPAIGN_BATCH_SIZE) {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(MAX_CAMPAIGN_BATCH_SIZE, Math.max(1, Math.floor(parsed)))
}

function emailProviderIdempotencyExpired(
  providerAttemptedAt: Date | null | undefined,
  now = new Date()
) {
  return Boolean(
    providerAttemptedAt &&
    providerAttemptedAt.getTime() <= now.getTime() - RESEND_IDEMPOTENCY_SAFETY_WINDOW_MS
  )
}

function getQstashConfig() {
  const token = process.env.QSTASH_TOKEN?.trim()
  const workerSecret = process.env.AUTOMATION_WORKER_SECRET?.trim()
  const baseUrl =
    process.env.AUTOMATION_BASE_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    cleanAppBaseUrl(process.env.NEXTAUTH_URL) ||
    ""

  if (!token || !workerSecret || !baseUrl) return null

  return {
    token,
    workerSecret,
    baseUrl: baseUrl.replace(/\/$/, ""),
    qstashUrl: (process.env.QSTASH_URL?.trim() || "https://qstash.upstash.io").replace(/\/$/, ""),
  }
}

export async function dispatchCampaignDeliveryBatch(
  campaignId: string,
  runAt: Date
): Promise<DispatchResult> {
  const config = getQstashConfig()
  if (!config) {
    return { ok: false, reason: "QStash is not configured; cron fallback will process the campaign" }
  }

  const destination = `${config.baseUrl}/api/internal/campaigns/${campaignId}/run`
  const response = await fetch(`${config.qstashUrl}/v2/publish/${destination}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      "Upstash-Method": "POST",
      "Upstash-Not-Before": String(
        Math.max(Math.floor(runAt.getTime() / 1000), Math.floor(Date.now() / 1000))
      ),
      "Upstash-Retries": "5",
      "Upstash-Retry-Delay": "pow(2, retried) * 1000",
      "Upstash-Forward-x-automation-secret": config.workerSecret,
      "Upstash-Label": "campaign-delivery",
    },
    body: JSON.stringify({ campaignId }),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => "")
    return { ok: false, reason: text || `QStash publish failed with ${response.status}` }
  }

  const payload = (await response.json().catch(() => null)) as { messageId?: string } | null
  const messageId = payload?.messageId || null

  await db.campaign.updateMany({
    where: { id: campaignId },
    data: {
      dispatchScheduledAt: new Date(),
      dispatchProviderMessageId: messageId,
    },
  })

  return { ok: true, messageId }
}

async function findCampaignForQueue(campaignId: string, studioId: string) {
  return db.campaign.findFirst({
    where: { id: campaignId, studioId },
    include: {
      targetSegments: {
        include: { segment: true },
      },
      exclusionTargets: {
        select: { excludedCampaignId: true },
      },
      segment: true,
      location: true,
      promotion: { select: { id: true, code: true, active: true, startsAt: true, endsAt: true } },
      studio: {
        include: {
          smsConfig: { select: { fromNumber: true } },
          emailConfig: true,
          appConfig: true,
          brandingConfig: true,
          typographyConfig: true,
        },
      },
    },
  })
}

async function resolveCampaignClients(
  campaign: NonNullable<Awaited<ReturnType<typeof findCampaignForQueue>>>
) {
  const targetedSegments =
    campaign.targetAll
      ? []
      : campaign.targetSegments.length > 0
        ? campaign.targetSegments.map((target) => target.segment)
        : campaign.segment
          ? [campaign.segment]
          : []

  if (!campaign.targetAll && targetedSegments.length === 0) {
    throw new CampaignDeliveryError("Select at least one segment or choose all clients before launching.")
  }

  // Every targeted group is checked against one read of the studio's clients.
  let allowedClientIds: Set<string> | null = null
  const evaluatedSegments = targetedSegments.length > 0 ? await evaluateStoredSegments(campaign.studioId, targetedSegments) : []
  for (const evaluated of evaluatedSegments) {
    const ids = new Set(evaluated.clients.map((client) => client.id))
    allowedClientIds =
      allowedClientIds == null ? ids : new Set([...allowedClientIds, ...ids])
  }

  const channel = campaign.channel as "EMAIL" | "SMS"
  const excludedCampaignIds = campaign.exclusionTargets.map((target) => target.excludedCampaignId)
  const excludedDeliveryRows = excludedCampaignIds.length > 0
    ? await db.campaignDelivery.findMany({
        where: {
          studioId: campaign.studioId,
          campaignId: { in: excludedCampaignIds },
          channel,
          status: { notIn: ["SKIPPED", "CANCELLED"] },
          campaign: {
            studioId: campaign.studioId,
            channel,
          },
        },
        select: {
          clientId: true,
          toAddress: true,
        },
      })
    : []
  const excludedClientIds = new Set(excludedDeliveryRows.map((delivery) => delivery.clientId))
  const excludedAddresses = new Set(
    excludedDeliveryRows
      .map((delivery) => normalizeMarketingRecipientAddress(channel, delivery.toAddress))
      .filter((address): address is string => Boolean(address))
  )
  const clients = await db.client.findMany({
    where: {
      studioId: campaign.studioId,
      isActive: true,
      ...marketingReachabilityWhere(channel),
      ...(campaign.locationId
        ? {
            bookings: {
              some: {
                classSession: { locationId: campaign.locationId },
              },
            },
          }
        : {}),
      ...(allowedClientIds ? { id: { in: [...allowedClientIds] } } : {}),
    },
    orderBy: { id: "asc" },
  })

  const suppressedEmailRows =
    channel === "EMAIL"
      ? await db.campaignDelivery.findMany({
          where: {
            studioId: campaign.studioId,
            channel: "EMAIL",
            status: { in: ["BOUNCED", "COMPLAINED"] },
          },
          select: { toAddress: true },
        })
      : []
  const suppressedEmails = new Set(
    suppressedEmailRows.map((row) => normalizeMarketingRecipientAddress("EMAIL", row.toAddress))
  )
  const seenAddresses = new Set<string>()
  const recipients = []
  let excludedRecipients = 0

  for (const client of clients) {
    if (!canReachMarketingClient(channel, client)) continue

    const address = normalizeMarketingRecipientAddress(
      channel,
      channel === "EMAIL" ? client.email : client.phone,
      campaign.studio.country
    )
    if (!address || seenAddresses.has(address)) continue
    if (channel === "EMAIL" && suppressedEmails.has(address)) continue

    seenAddresses.add(address)
    if (excludedClientIds.has(client.id) || excludedAddresses.has(address)) {
      excludedRecipients += 1
      continue
    }
    recipients.push({ client, address })

    if (recipients.length > MAX_CAMPAIGN_RECIPIENTS) {
      throw new CampaignDeliveryError(
        `Campaign audience exceeds the ${MAX_CAMPAIGN_RECIPIENTS.toLocaleString()} recipient safety limit.`,
        413
      )
    }
  }

  return { recipients, excludedRecipients }
}

async function existingQueueResult(campaignId: string) {
  const [campaign, totalRecipients] = await Promise.all([
    db.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, status: true, scheduledAt: true, queuedAt: true },
    }),
    db.campaignDelivery.count({ where: { campaignId } }),
  ])

  if (!campaign || totalRecipients === 0) return null
  const runAt = campaign.scheduledAt || campaign.queuedAt || new Date()
  const dispatch = campaign.status === "SCHEDULED" || campaign.status === "SENDING"
    ? await dispatchCampaignDeliveryBatch(campaignId, runAt)
    : { ok: true as const, messageId: null }

  return {
    campaignId,
    status: campaign.status,
    totalRecipients,
    runAt,
    alreadyQueued: true,
    dispatch,
  }
}

export async function previewCampaignAudience({
  campaignId,
  studioId,
}: PreviewCampaignAudienceParams) {
  const campaign = await findCampaignForQueue(campaignId, studioId)
  if (!campaign) throw new CampaignDeliveryError("Campaign not found", 404)

  if (campaign.channel !== "EMAIL" && campaign.channel !== "SMS") {
    throw new CampaignDeliveryError("Campaign channel must be email or SMS to preview.")
  }

  if (campaign.status !== "DRAFT") {
    throw new CampaignDeliveryError("Only draft campaigns can refresh their audience preview.", 409)
  }

  const { recipients, excludedRecipients } = await resolveCampaignClients(campaign)
  const latestCampaign = await db.campaign.findFirst({
    where: { id: campaign.id, studioId, status: "DRAFT" },
    select: { updatedAt: true },
  })

  if (!latestCampaign || latestCampaign.updatedAt.getTime() !== campaign.updatedAt.getTime()) {
    throw new CampaignDeliveryError(
      "Campaign changed while its audience was being checked. Refresh the campaign and try again.",
      409
    )
  }

  return {
    campaignId: campaign.id,
    eligibleRecipients: recipients.length,
    excludedRecipients,
    matchedRecipients: recipients.length + excludedRecipients,
    checkedAt: new Date().toISOString(),
    campaignUpdatedAt: latestCampaign.updatedAt.toISOString(),
  }
}

/** Each recipient's credits as campaign placeholders: "{creditsLeft}", "{packName}", "{packExpiryDate}". */
export async function loadCampaignRecipientCredits(
  studio: { id: string; timezone?: string | null; locationScopedCreditsEnabled?: boolean | null },
  clientIds: string[],
  options: {
    /** A campaign for one location counts that location's credits in location-scoped studios. */
    locationId?: string | null
    /** When the email goes out: credits that run out before then don't count. */
    sendAt?: Date
  } = {}
) {
  const credits = new Map<string, CampaignTemplateCredits>()
  if (clientIds.length === 0) return credits
  const [summaries, firstExpiries] = await Promise.all([
    getClientCreditSummaries(db, { studio, studioId: studio.id, clientIds, now: options.sendAt }),
    getClientFirstCreditExpiries(db, {
      studio,
      studioId: studio.id,
      clientIds,
      locationId: options.locationId,
      now: options.sendAt,
    }),
  ])
  for (const clientId of clientIds) {
    const firstExpiry = firstExpiries.get(clientId)
    const summary = summaries.get(clientId)
    const total =
      summary?.locationScoped && options.locationId
        ? summary.balances.find((balance) => balance.locationId === options.locationId)?.credits ?? 0
        : summary?.total ?? 0
    credits.set(clientId, {
      creditsLeft: describeCreditsLeft(total),
      packName: firstExpiry?.title ?? "",
      packExpiryDate: firstExpiry
        ? formatDateInTimeZone(firstExpiry.expiresAt, studio.timezone || "UTC", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          })
        : "",
    })
  }
  return credits
}

export const REFERRAL_LINK_NOT_LIVE_MESSAGE =
  "Turn on refer a friend for members before sending a message with a personal refer a friend link."

/**
 * Everything a launch does before it writes anything: checks the draft, works out who gets it and
 * renders each person's email or text. For a draft it only reads, so it doubles as a dry run of a send.
 * The one write: a message with {referralLink} makes the missing refer a friend links for its recipients.
 */
export async function prepareCampaignDeliveries({
  campaignId,
  studioId,
}: QueueCampaignDeliveriesParams) {
  const campaign = await findCampaignForQueue(campaignId, studioId)
  if (!campaign) throw new CampaignDeliveryError("Campaign not found", 404)

  if (campaign.channel !== "EMAIL" && campaign.channel !== "SMS") {
    throw new CampaignDeliveryError("Campaign channel must be email or SMS to launch.")
  }

  if (campaign.status !== "DRAFT") {
    if (campaign.status === "CANCELLED") {
      throw new CampaignDeliveryError("Cancelled campaigns cannot be launched again.", 409)
    }
    const existing = await existingQueueResult(campaignId)
    if (existing) return { kind: "alreadyQueued" as const, existing }
    throw new CampaignDeliveryError(
      "Only draft campaigns can be launched. This campaign has no durable delivery queue.",
      409
    )
  }

  if (campaign.scheduledAt && campaign.scheduledAt.getTime() <= Date.now()) {
    throw new CampaignDeliveryError(
      "The scheduled send time has passed. Edit the draft and choose a future time or Send now.",
      409
    )
  }

  // Text campaigns need the studio's own verified Twilio account and CURRENT's switches.
  const textReadiness = campaign.channel === "SMS" ? await getStudioTextReadiness(campaign.studioId, "MARKETING") : null
  if (textReadiness && !textReadiness.ready) {
    throw new CampaignDeliveryError(textReadiness.message, 409)
  }

  // Catch variables that can never fill in BEFORE anything is queued. Otherwise
  // every single delivery fails later with "Unresolved campaign variable".
  const abTest = campaignRunsAbTest(campaign)
  const campaignTemplates = [
    campaign.subject,
    campaign.body,
    campaign.htmlBody,
    ...(abTest ? [campaign.variantBSubject, campaign.variantBBody, campaign.variantBHtmlBody] : []),
  ]
  const usedVariables = new Set(extractCampaignTemplateVariableKeys(...campaignTemplates))
  const unsupportedVariables = findUnsupportedCampaignTemplateVariables(...campaignTemplates)
  if (unsupportedVariables.length > 0) {
    const tokens = unsupportedVariables.map((key) => `{${key}}`).join(", ")
    throw new CampaignDeliveryError(
      `This campaign uses ${tokens}, which a campaign can't fill in. Edit the campaign and remove ${unsupportedVariables.length === 1 ? "it" : "them"}, or use one of the listed variables.`
    )
  }
  if (!campaign.promotion?.active && (usedVariables.has("promoCode") || usedVariables.has("promoBookingLink"))) {
    throw new CampaignDeliveryError(
      "This campaign uses the promo code or promo booking link, but no active discount code is attached. Edit the campaign and choose a code, or remove those variables."
    )
  }
  if (!campaign.locationId && (usedVariables.has("locationName") || usedVariables.has("locationAddress"))) {
    throw new CampaignDeliveryError(
      "This campaign uses a location variable but is set to all locations. Edit the campaign and pick one location, or remove those variables."
    )
  }
  // A personal refer a friend link only earns rewards while refer a friend is on for members.
  const usesReferralLink = usedVariables.has(REFERRAL_LINK_VARIABLE_KEY)
  if (usesReferralLink) {
    const referralProgram = await loadLiveReferralProgram(campaign.studioId).catch((error) => {
      if (isMissingReferralTable(error)) return null
      throw error
    })
    if (!referralProgram) throw new CampaignDeliveryError(REFERRAL_LINK_NOT_LIVE_MESSAGE)
  }

  const { recipients, excludedRecipients } = await resolveCampaignClients(campaign)
  if (recipients.length === 0) {
    throw new CampaignDeliveryError(
      excludedRecipients > 0
        ? "No reachable recipients remain after applying the selected campaign exclusions."
        : "No reachable recipients remain for this campaign channel."
    )
  }

  const now = new Date()
  const scheduledAt = campaign.scheduledAt && campaign.scheduledAt.getTime() > now.getTime()
    ? campaign.scheduledAt
    : null
  const runAt = scheduledAt || now
  const nextCampaignStatus = scheduledAt ? ("SCHEDULED" as const) : ("SENDING" as const)
  const emailRouting = campaign.channel === "EMAIL"
    ? await getStudioFromAddress(campaign.studioId)
    : null
  const fromAddress = campaign.channel === "EMAIL"
    ? emailRouting?.from || `campaign@${campaign.studio.subdomain}.local`
    : textReadiness?.ready ? textReadiness.account.sender : ""
  if (!fromAddress) {
    throw new CampaignDeliveryError("SMS delivery is not configured for this studio.", 409)
  }
  if (textReadiness?.ready) {
    const left = await remainingStudioTextsThisMonth(campaign.studioId, textReadiness.account.monthlyLimit, runAt)
    if (left !== null && recipients.length > left) {
      throw new CampaignDeliveryError(
        `This campaign would send ${recipients.length.toLocaleString("en-GB")} texts, but only ${left.toLocaleString("en-GB")} are left this month. Ask CURRENT to raise the monthly limit, or send to a smaller group.`,
        409
      )
    }
  }
  const textFooter = campaign.channel === "SMS" ? await loadMarketingTextFooter(campaign.studioId) : null
  const usesCredits = [...usedVariables].some((key) => CAMPAIGN_CREDIT_VARIABLE_KEYS.has(key))
  const creditsByClient = usesCredits
    ? await loadCampaignRecipientCredits(campaign.studio, recipients.map(({ client }) => client.id), {
        locationId: campaign.locationId,
        sendAt: runAt,
      })
    : null
  if (creditsByClient) {
    // "Your credits expire on ." must never go out: most packs have no expiry date.
    for (const key of ["packExpiryDate", "packName"] as const) {
      if (!usedVariables.has(key)) continue
      const blank = recipients.filter(({ client }) => !creditsByClient.get(client.id)?.[key]).length
      if (blank === 0) continue
      throw new CampaignDeliveryError(
        `${blank.toLocaleString("en-GB")} of the ${recipients.length.toLocaleString("en-GB")} people this goes to have no class pack with an expiry date, so {${key}} would be blank in their email. Remove {${key}} from the email, or send it to a group whose packs expire. Nothing was sent.`,
        422
      )
    }
  }

  // Last, once every other check has passed: each recipient's own link, made in batches for
  // those who don't have one yet. Never for anyone outside this send.
  let referralLinksByClient: Map<string, string> | null = null
  if (usesReferralLink) {
    try {
      referralLinksByClient = await getOrCreateReferralLinks(
        campaign.studioId,
        recipients.map(({ client }) => ({ id: client.id, firstName: client.firstName }))
      )
    } catch (error) {
      console.error("Campaign refer a friend links could not be made:", { campaignId: campaign.id, error })
      throw new CampaignDeliveryError(
        "The personal refer a friend links could not be made just now. Nothing was sent. Please try again.",
        503
      )
    }
  }

  const deliveryRows: Prisma.CampaignDeliveryCreateManyInput[] = []
  const messageRows: Prisma.MessageCreateManyInput[] = []
  // A/B test: half get version B, picked at random. Otherwise everyone gets the one version.
  const assigned = abTest
    ? assignCampaignVersions(recipients)
    : recipients.map((item) => ({ item, version: null as CampaignVersion | null }))
  for (const { item: { client, address }, version } of assigned) {
    const deliveryId = `campaign_delivery_${randomUUID()}`
    const messageId = `campaign_message_${randomUUID()}`
    const unsubscribeUrl = buildMarketingOptOutUrl({
      studioId: campaign.studioId,
      clientId: client.id,
      channel: campaign.channel,
      email: campaign.channel === "EMAIL" ? client.email : undefined,
    })
    let rendered: Awaited<ReturnType<typeof renderCampaignDelivery>>
    try {
      rendered = await renderCampaignDelivery({
        campaign: { ...campaignVersionContent(campaign, version), channel: campaign.channel as "EMAIL" | "SMS" },
        studio: campaign.studio,
        client,
        unsubscribeUrl,
        credits: creditsByClient?.get(client.id) ?? null,
        referralLink: referralLinksByClient?.get(client.id) ?? null,
        smsFooter: textFooter?.(client.id),
      })
    } catch (error) {
      // Nothing is queued yet: say what is wrong instead of a bare server error.
      console.error("Campaign delivery could not be prepared:", { campaignId: campaign.id, clientId: client.id, error })
      throw new CampaignDeliveryError(
        `This campaign could not be prepared for ${client.firstName || "one recipient"}: ${error instanceof Error ? error.message : "unknown problem"}. Nothing was sent.`,
        422
      )
    }

    deliveryRows.push({
      id: deliveryId,
      status: "PENDING" as const,
      channel: campaign.channel,
      idempotencyKey: `campaign:${campaign.id}:client:${client.id}`,
      runAt,
      campaignId: campaign.id,
      studioId: campaign.studioId,
      clientId: client.id,
      clientRecordId: client.id,
      messageId,
      toAddress: address,
      fromAddress,
      replyToAddress: campaign.channel === "EMAIL"
        ? generateMessageReplyAddress(messageId, emailRouting?.replyDomain)
        : null,
      unsubscribeUrl,
      subject: rendered.subject,
      body: rendered.body,
      htmlBody: rendered.htmlBody,
      variant: version,
    })
    messageRows.push({
      id: messageId,
      channel: campaign.channel,
      direction: "OUTBOUND" as const,
      status: "QUEUED" as const,
      subject: rendered.subject,
      body: rendered.body,
      htmlBody: rendered.htmlBody,
      fromAddress,
      toAddress: address,
      fromName: campaign.studio.name,
      toName: `${client.firstName} ${client.lastName}`.trim(),
      threadId: `s_${campaign.studioId}_c_${client.id}`,
      studioId: campaign.studioId,
      clientId: client.id,
      campaignId: campaign.id,
    })
  }

  return { kind: "prepared" as const, campaign, abTest, assigned, deliveryRows, messageRows, now, runAt, nextCampaignStatus }
}

export async function queueCampaignDeliveries({
  campaignId,
  studioId,
}: QueueCampaignDeliveriesParams) {
  const prepared = await prepareCampaignDeliveries({ campaignId, studioId })
  if (prepared.kind === "alreadyQueued") return prepared.existing
  const { campaign, abTest, assigned, deliveryRows, messageRows, now, runAt, nextCampaignStatus } = prepared

  try {
    const totalRecipients = await db.$transaction(async (tx) => {
      const claim = await tx.campaign.updateMany({
        where: {
          id: campaign.id,
          studioId,
          status: "DRAFT",
          // Do not queue a payload resolved from an older draft if an edit won
          // the race after this launch request read the campaign.
          updatedAt: campaign.updatedAt,
        },
        data: {
          status: nextCampaignStatus,
          queuedAt: now,
          totalRecipients: deliveryRows.length,
          sentCount: 0,
          deliveredCount: 0,
          openedCount: 0,
          clickedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          sentAt: null,
          dispatchScheduledAt: null,
          dispatchProviderMessageId: null,
        },
      })

      if (claim.count === 0) {
        throw new CampaignDeliveryError(
          "Campaign changed or launch was already claimed. Refresh before trying again.",
          409
        )
      }

      await tx.message.createMany({
        data: messageRows,
        skipDuplicates: true,
      })
      await tx.campaignDelivery.createMany({
        data: deliveryRows,
        skipDuplicates: true,
      })
      // Everyone this campaign goes to may use the "sent to" special offers linked in it. Recorded
      // in the same transaction, so no email is queued without its recipient being recorded.
      // With an A/B test each version's offer links go to the people who get that version.
      const versions: Array<CampaignVersion | null> = abTest ? ["A", "B"] : [null]
      for (const version of versions) {
        const content = campaignVersionContent(campaign, version)
        await recordSpecialOfferRecipientsForCampaign({
          studioId: campaign.studioId,
          campaignId: campaign.id,
          contents: [content.body, content.htmlBody],
          clientIds: assigned.filter((entry) => entry.version === version).map(({ item }) => item.client.id),
        }, tx)
      }

      return tx.campaignDelivery.count({ where: { campaignId: campaign.id } })
    })

    const dispatch = await dispatchCampaignDeliveryBatch(campaign.id, runAt)
    return {
      campaignId: campaign.id,
      status: nextCampaignStatus,
      totalRecipients,
      runAt,
      alreadyQueued: false,
      dispatch,
    }
  } catch (error) {
    if (error instanceof CampaignDeliveryError && error.status === 409) {
      const existing = await existingQueueResult(campaign.id)
      if (existing) return existing
    }
    throw error
  }
}

export async function finalizeCampaignIfComplete(campaignId: string) {
  const [total, remaining] = await Promise.all([
    db.campaignDelivery.count({ where: { campaignId } }),
    db.campaignDelivery.count({
      where: {
        campaignId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
    }),
  ])
  if (total === 0 || remaining > 0) return false

  const result = await db.campaign.updateMany({
    where: { id: campaignId, status: { in: ["SCHEDULED", "SENDING"] } },
    data: { status: "SENT", sentAt: new Date() },
  })
  return result.count > 0
}

async function reconcileCompletedCampaigns(limit = 100) {
  const active = await db.campaign.findMany({
    where: {
      status: { in: ["SCHEDULED", "SENDING"] },
      deliveries: { some: {} },
    },
    orderBy: { queuedAt: "asc" },
    take: limit,
    select: { id: true },
  })

  let finalized = 0
  for (const campaign of active) {
    if (await finalizeCampaignIfComplete(campaign.id)) finalized += 1
  }
  return finalized
}

async function markDeliverySkipped(deliveryId: string, campaignId: string, reason: string) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`)
    const delivery = await tx.campaignDelivery.findUnique({
      where: { id: deliveryId },
      select: { messageId: true },
    })
    const transition = await tx.campaignDelivery.updateMany({
      where: { id: deliveryId, status: "PROCESSING" },
      data: {
        status: "SKIPPED",
        skippedReason: reason,
        error: null,
        processedAt: new Date(),
      },
    })
    if (transition.count > 0) {
      if (delivery?.messageId) {
        await tx.message.updateMany({
          where: { id: delivery.messageId, status: { in: ["DRAFT", "QUEUED"] } },
          data: { status: "FAILED", failedReason: reason },
        })
      }
      await tx.campaign.update({
        where: { id: campaignId },
        data: { skippedCount: { increment: 1 } },
      })
    }
  })
  await finalizeCampaignIfComplete(campaignId)
}

async function markDeliveryFailed(deliveryId: string, campaignId: string, reason: string) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`)
    const delivery = await tx.campaignDelivery.findUnique({
      where: { id: deliveryId },
      select: { messageId: true },
    })
    const transition = await tx.campaignDelivery.updateMany({
      where: { id: deliveryId, status: "PROCESSING" },
      data: {
        status: "FAILED",
        error: reason,
        failedAt: new Date(),
        processedAt: new Date(),
      },
    })
    if (transition.count > 0) {
      if (delivery?.messageId) {
        await tx.message.updateMany({
          where: { id: delivery.messageId, status: { in: ["DRAFT", "QUEUED"] } },
          data: { status: "FAILED", failedReason: reason },
        })
      }
      await tx.campaign.update({
        where: { id: campaignId },
        data: { failedCount: { increment: 1 } },
      })
    }
  })
  await finalizeCampaignIfComplete(campaignId)
}

async function markDeliveryCancelled(deliveryId: string, reason: string) {
  await db.$transaction(async (tx) => {
    const delivery = await tx.campaignDelivery.findUnique({
      where: { id: deliveryId },
      select: { messageId: true },
    })
    const transition = await tx.campaignDelivery.updateMany({
      where: { id: deliveryId, status: "PROCESSING" },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        processedAt: new Date(),
        skippedReason: reason,
      },
    })
    if (transition.count > 0 && delivery?.messageId) {
      await tx.message.updateMany({
        where: { id: delivery.messageId, status: { in: ["DRAFT", "QUEUED"] } },
        data: { status: "FAILED", failedReason: reason },
      })
    }
  })
}

async function markDeliverySent(params: {
  deliveryId: string
  campaignId: string
  messageId: string
  providerMessageId?: string | null
}) {
  const now = new Date()
  await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${params.campaignId} FOR UPDATE`)
    const transition = await tx.campaignDelivery.updateMany({
      where: { id: params.deliveryId, status: "PROCESSING" },
      data: {
        status: "SENT",
        providerMessageId: params.providerMessageId || null,
        sentAt: now,
        processedAt: now,
        error: null,
      },
    })
    await tx.message.updateMany({
      where: { id: params.messageId, status: { in: ["DRAFT", "QUEUED"] } },
      data: {
        status: "SENT",
        sentAt: now,
        externalId: params.providerMessageId || null,
        failedReason: null,
      },
    })
    if (params.providerMessageId) {
      await tx.message.updateMany({
        where: { id: params.messageId, externalId: null },
        data: { externalId: params.providerMessageId },
      })
    }
    await tx.message.updateMany({
      where: {
        id: params.messageId,
        status: { in: ["SENT", "DELIVERED", "OPENED", "CLICKED"] },
        sentAt: null,
      },
      data: { sentAt: now },
    })
    if (transition.count > 0) {
      await tx.campaign.update({
        where: { id: params.campaignId },
        data: { sentCount: { increment: 1 } },
      })
    }
  })
  await finalizeCampaignIfComplete(params.campaignId)
}

async function ensureDeliveryMessage(delivery: Awaited<ReturnType<typeof loadClaimedDelivery>>) {
  return delivery?.message || null
}

async function loadClaimedDelivery(deliveryId: string) {
  return db.campaignDelivery.findUnique({
    where: { id: deliveryId },
    include: {
      campaign: true,
      client: true,
      studio: true,
      message: true,
    },
  })
}

async function currentContactIsSuppressed(delivery: NonNullable<Awaited<ReturnType<typeof loadClaimedDelivery>>>) {
  if (delivery.channel !== "EMAIL") return false
  return Boolean(await db.campaignDelivery.findFirst({
    where: {
      studioId: delivery.studioId,
      channel: "EMAIL",
      toAddress: delivery.toAddress,
      status: { in: ["BOUNCED", "COMPLAINED"] },
      id: { not: delivery.id },
    },
    select: { id: true },
  }))
}

class MessageNotReadyForProviderError extends Error {}

async function claimProviderAttempt(
  deliveryId: string,
  campaignId: string,
  messageId: string
): Promise<
  "claimed" |
  "campaign-inactive" |
  "delivery-state" |
  "message-state" |
  "idempotency-expired"
> {
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`)
      const campaign = await tx.campaign.findUnique({
        where: { id: campaignId },
        select: { status: true },
      })
      if (campaign?.status !== "SCHEDULED" && campaign?.status !== "SENDING") {
        return "campaign-inactive" as const
      }

      const claimedDeliveries = await tx.$queryRaw<Array<{
        status: string
        channel: string
        providerAttemptedAt: Date | null
      }>>(Prisma.sql`
        SELECT status, channel, "providerAttemptedAt"
        FROM "CampaignDelivery"
        WHERE id = ${deliveryId}
        FOR UPDATE
      `)
      const claimedDelivery = claimedDeliveries[0]
      if (claimedDelivery?.status !== "PROCESSING") return "delivery-state" as const
      if (
        claimedDelivery.channel === "EMAIL" &&
        emailProviderIdempotencyExpired(claimedDelivery.providerAttemptedAt)
      ) {
        return "idempotency-expired" as const
      }
      if (!claimedDelivery.providerAttemptedAt) {
        // Preserve the first provider-attempt timestamp. Resend's idempotency
        // window is anchored to the first use of this delivery's stable key.
        await tx.campaignDelivery.update({
          where: { id: deliveryId },
          data: { providerAttemptedAt: new Date() },
        })
      }

      const messageClaim = await tx.message.updateMany({
        where: {
          id: messageId,
          status: { in: ["DRAFT", "QUEUED", "FAILED"] },
          externalId: null,
        },
        data: { status: "QUEUED", failedReason: null },
      })
      if (messageClaim.count === 0) {
        // Roll back providerAttemptedAt as well as the Message mutation. The
        // caller will reconcile the newer lifecycle state without sending.
        throw new MessageNotReadyForProviderError()
      }
      return "claimed" as const
    })
  } catch (error) {
    if (error instanceof MessageNotReadyForProviderError) return "message-state"
    throw error
  }
}

export async function processCampaignDeliveryById(deliveryId: string) {
  const claim = await db.campaignDelivery.updateMany({
    where: {
      id: deliveryId,
      status: "PENDING",
      runAt: { lte: new Date() },
    },
    data: {
      status: "PROCESSING",
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
    },
  })
  if (claim.count === 0) {
    return { handled: false, status: "already-claimed" as const }
  }

  const delivery = await loadClaimedDelivery(deliveryId)
  if (!delivery) return { handled: false, status: "missing" as const }
  if (delivery.status !== "PROCESSING") {
    return { handled: false, status: "state-changed" as const }
  }

  if (delivery.campaign.status === "CANCELLED") {
    await markDeliveryCancelled(delivery.id, "Campaign was cancelled")
    return { handled: true, status: "cancelled" as const }
  }

  if (delivery.campaign.status !== "SCHEDULED" && delivery.campaign.status !== "SENDING") {
    await markDeliverySkipped(delivery.id, delivery.campaignId, "Campaign is not active for delivery")
    return { handled: true, status: "skipped" as const }
  }

  const client = delivery.client
  if (!client) {
    await markDeliverySkipped(
      delivery.id,
      delivery.campaignId,
      "Client record was deleted after campaign queueing"
    )
    return { handled: true, status: "skipped" as const }
  }

  await db.campaign.updateMany({
    where: { id: delivery.campaignId, status: "SCHEDULED" },
    data: { status: "SENDING" },
  })

  const channel = delivery.channel as "EMAIL" | "SMS"
  const currentAddress = normalizeMarketingRecipientAddress(
    channel,
    channel === "EMAIL" ? client.email : client.phone,
    delivery.studio.country
  )
  if (!canReachMarketingClient(channel, client)) {
    await markDeliverySkipped(delivery.id, delivery.campaignId, "Marketing consent or contact details are no longer valid")
    return { handled: true, status: "skipped" as const }
  }
  if (currentAddress !== delivery.toAddress) {
    await markDeliverySkipped(delivery.id, delivery.campaignId, "Recipient contact address changed after the campaign was queued")
    return { handled: true, status: "skipped" as const }
  }
  if (await currentContactIsSuppressed(delivery)) {
    await markDeliverySkipped(delivery.id, delivery.campaignId, "Recipient address previously bounced or complained")
    return { handled: true, status: "skipped" as const }
  }

  const message = await ensureDeliveryMessage(delivery)
  if (!message) {
    await markDeliveryFailed(delivery.id, delivery.campaignId, "Unable to create campaign message")
    return { handled: true, status: "failed" as const }
  }

  if (MESSAGE_SUCCESS_STATUSES.includes(message.status as typeof MESSAGE_SUCCESS_STATUSES[number])) {
    await markDeliverySent({
      deliveryId: delivery.id,
      campaignId: delivery.campaignId,
      messageId: message.id,
      providerMessageId: message.externalId,
    })
    return { handled: true, status: "sent" as const }
  }

  if (channel === "EMAIL" && emailProviderIdempotencyExpired(delivery.providerAttemptedAt)) {
    await markDeliveryFailed(delivery.id, delivery.campaignId, EMAIL_IDEMPOTENCY_EXPIRED_REASON)
    return { handled: true, status: "failed" as const }
  }

  const providerAttemptClaim = await claimProviderAttempt(
    delivery.id,
    delivery.campaignId,
    message.id
  )
  if (providerAttemptClaim !== "claimed") {
    const currentMessage = await db.message.findUnique({ where: { id: message.id } })
    if (currentMessage && MESSAGE_SUCCESS_STATUSES.includes(
      currentMessage.status as typeof MESSAGE_SUCCESS_STATUSES[number]
    )) {
      await markDeliverySent({
        deliveryId: delivery.id,
        campaignId: delivery.campaignId,
        messageId: currentMessage.id,
        providerMessageId: currentMessage.externalId,
      })
      return { handled: true, status: "sent" as const }
    }

    const currentCampaign = await db.campaign.findUnique({
      where: { id: delivery.campaignId },
      select: { status: true },
    })
    if (currentCampaign?.status === "CANCELLED") {
      await markDeliveryCancelled(delivery.id, "Campaign was cancelled before provider delivery")
      return { handled: true, status: "cancelled" as const }
    }
    if (providerAttemptClaim === "idempotency-expired") {
      await markDeliveryFailed(delivery.id, delivery.campaignId, EMAIL_IDEMPOTENCY_EXPIRED_REASON)
      return { handled: true, status: "failed" as const }
    }
    if (providerAttemptClaim === "delivery-state") {
      return { handled: false, status: "state-changed" as const }
    }

    await markDeliveryFailed(
      delivery.id,
      delivery.campaignId,
      "Linked message state changed before provider delivery"
    )
    return { handled: true, status: "failed" as const }
  }

  try {
    const result = await sendCampaignDelivery({
      channel,
      campaignId: delivery.campaignId,
      clientId: delivery.clientId,
      deliveryId: delivery.id,
      studioId: delivery.studioId,
      toAddress: delivery.toAddress,
      toName: `${client.firstName} ${client.lastName}`.trim(),
      fromAddress: delivery.fromAddress,
      subject: delivery.subject,
      body: delivery.body,
      htmlBody: delivery.htmlBody,
      replyTo: delivery.replyToAddress,
      unsubscribeUrl: delivery.unsubscribeUrl,
      idempotencyKey: delivery.idempotencyKey,
    })

    if (result.blocked || result.messageId?.startsWith("blocked_")) {
      const blockedReason = result.skippedReason || "Blocked by the studio outbound communication lock"
      await db.message.updateMany({
        where: { id: message.id, status: { in: ["DRAFT", "QUEUED"] } },
        data: { status: "FAILED", failedReason: blockedReason },
      })
      await markDeliverySkipped(delivery.id, delivery.campaignId, blockedReason)
      return { handled: true, status: "skipped" as const }
    }

    if (!result.success) {
      const reason = result.error || "Campaign provider send failed"
      await db.message.updateMany({
        where: { id: message.id, status: { in: ["DRAFT", "QUEUED"] } },
        data: { status: "FAILED", failedReason: reason },
      })

      if (result.ambiguous || delivery.attempts >= MAX_CAMPAIGN_DELIVERY_ATTEMPTS) {
        await markDeliveryFailed(delivery.id, delivery.campaignId, reason)
        return { handled: true, status: "failed" as const }
      }

      await db.campaignDelivery.updateMany({
        where: { id: delivery.id, status: "PROCESSING" },
        data: { status: "PENDING", error: reason, processedAt: null },
      })
      return { handled: true, status: "retry" as const }
    }

    await markDeliverySent({
      deliveryId: delivery.id,
      campaignId: delivery.campaignId,
      messageId: message.id,
      providerMessageId: result.messageId || null,
    })
    return { handled: true, status: "sent" as const }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Campaign provider send failed"
    await db.message.updateMany({
      where: { id: message.id, status: { in: ["DRAFT", "QUEUED"] } },
      data: { status: "FAILED", failedReason: reason },
    })

    // Any exception after entering the Twilio path is ambiguous: the provider
    // may have accepted the text before our process lost the response or DB
    // update. Fail closed rather than risking a duplicate SMS.
    if (channel === "SMS" || delivery.attempts >= MAX_CAMPAIGN_DELIVERY_ATTEMPTS) {
      await markDeliveryFailed(delivery.id, delivery.campaignId, reason)
      return { handled: true, status: "failed" as const }
    }

    await db.campaignDelivery.updateMany({
      where: { id: delivery.id, status: "PROCESSING" },
      data: { status: "PENDING", error: reason, processedAt: null },
    })
    return { handled: true, status: "retry" as const }
  }
}

export async function recoverStaleCampaignDeliveries(now = new Date()) {
  const staleBefore = new Date(now.getTime() - STALE_CAMPAIGN_DELIVERY_MS)
  const emailIdempotencyExpiresBefore = new Date(
    now.getTime() - RESEND_IDEMPOTENCY_SAFETY_WINDOW_MS
  )
  const ambiguousSms = await db.campaignDelivery.findMany({
    where: {
      status: "PROCESSING",
      channel: "SMS",
      providerAttemptedAt: { not: null },
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lt: staleBefore } },
      ],
    },
    select: { id: true, campaignId: true },
  })
  for (const delivery of ambiguousSms) {
    await markDeliveryFailed(
      delivery.id,
      delivery.campaignId,
      "SMS worker became stale after provider delivery began; not retried to avoid a duplicate"
    )
  }

  const expiredEmail = await db.campaignDelivery.findMany({
    where: {
      status: "PROCESSING",
      channel: "EMAIL",
      providerAttemptedAt: { lte: emailIdempotencyExpiresBefore },
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lt: staleBefore } },
      ],
    },
    select: { id: true, campaignId: true },
  })
  for (const delivery of expiredEmail) {
    await markDeliveryFailed(
      delivery.id,
      delivery.campaignId,
      EMAIL_IDEMPOTENCY_EXPIRED_REASON
    )
  }

  const recovered = await db.campaignDelivery.updateMany({
    where: {
      status: "PROCESSING",
      attempts: { lt: MAX_CAMPAIGN_DELIVERY_ATTEMPTS },
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "PENDING",
      error: "Recovered stale processing delivery",
      processedAt: null,
    },
  })

  const exhausted = await db.campaignDelivery.findMany({
    where: {
      status: "PROCESSING",
      attempts: { gte: MAX_CAMPAIGN_DELIVERY_ATTEMPTS },
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lt: staleBefore } },
      ],
    },
    select: { id: true, campaignId: true },
  })
  for (const delivery of exhausted) {
    await markDeliveryFailed(delivery.id, delivery.campaignId, "Delivery exhausted attempts after stale worker recovery")
  }

  return {
    recovered: recovered.count,
    failed: exhausted.length + ambiguousSms.length + expiredEmail.length,
    ambiguousSms: ambiguousSms.length,
    expiredEmail: expiredEmail.length,
  }
}

export async function processCampaignDeliveryBatch(campaignId: string, limit = DEFAULT_CAMPAIGN_BATCH_SIZE) {
  const batchSize = normalizedBatchSize(limit)
  const recovery = await recoverStaleCampaignDeliveries()
  const due = await db.campaignDelivery.findMany({
    where: {
      campaignId,
      status: "PENDING",
      runAt: { lte: new Date() },
    },
    orderBy: [{ runAt: "asc" }, { createdAt: "asc" }],
    take: batchSize,
    select: { id: true },
  })

  let sent = 0
  let skipped = 0
  let failed = 0
  let retry = 0
  for (const delivery of due) {
    const result = await processCampaignDeliveryById(delivery.id)
    if (!result.handled) continue
    if (result.status === "sent") sent += 1
    else if (result.status === "failed") failed += 1
    else if (result.status === "retry") retry += 1
    else skipped += 1
  }

  const remaining = await db.campaignDelivery.count({
    where: {
      campaignId,
      status: "PENDING",
      runAt: { lte: new Date() },
    },
  })
  let continuation: DispatchResult | null = null
  if (remaining > 0 && retry === 0) {
    continuation = await dispatchCampaignDeliveryBatch(campaignId, new Date())
  }
  await finalizeCampaignIfComplete(campaignId)

  return {
    recovery,
    processed: due.length,
    sent,
    skipped,
    failed,
    retry,
    remaining,
    continuation,
    shouldRetry: retry > 0 || Boolean(continuation && !continuation.ok),
  }
}

export async function processDueCampaignDeliveries(limit = DEFAULT_CAMPAIGN_BATCH_SIZE) {
  const batchSize = normalizedBatchSize(limit)
  const recovery = await recoverStaleCampaignDeliveries()
  const due = await db.campaignDelivery.findMany({
    where: {
      status: "PENDING",
      runAt: { lte: new Date() },
    },
    orderBy: [{ runAt: "asc" }, { createdAt: "asc" }],
    take: batchSize,
    select: { id: true },
  })

  let sent = 0
  let skipped = 0
  let failed = 0
  let retry = 0
  for (const delivery of due) {
    const result = await processCampaignDeliveryById(delivery.id)
    if (!result.handled) continue
    if (result.status === "sent") sent += 1
    else if (result.status === "failed") failed += 1
    else if (result.status === "retry") retry += 1
    else skipped += 1
  }
  const finalized = await reconcileCompletedCampaigns()

  return {
    recovery,
    processed: due.length,
    sent,
    skipped,
    failed,
    retry,
    finalized,
  }
}

export async function cancelCampaignDeliveries(
  campaignId: string,
  studioId: string,
  reason = "Campaign cancelled"
) {
  const now = new Date()
  return db.$transaction(async (tx) => {
    const campaign = await tx.campaign.updateMany({
      where: {
        id: campaignId,
        studioId,
        status: { in: ["DRAFT", "SCHEDULED", "SENDING", "PAUSED"] },
      },
      data: { status: "CANCELLED" },
    })
    if (campaign.count === 0) return { cancelled: false, deliveries: 0, inFlight: 0 }

    const pendingMessages = await tx.campaignDelivery.findMany({
      where: { campaignId, status: "PENDING", messageId: { not: null } },
      select: { messageId: true },
    })
    const deliveries = await tx.campaignDelivery.updateMany({
      where: { campaignId, status: "PENDING" },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        processedAt: now,
        skippedReason: reason,
      },
    })
    const messageIds = pendingMessages.flatMap((delivery) => delivery.messageId ? [delivery.messageId] : [])
    if (messageIds.length > 0) {
      await tx.message.updateMany({
        where: { id: { in: messageIds }, status: { in: ["DRAFT", "QUEUED"] } },
        data: { status: "FAILED", failedReason: reason },
      })
    }
    const inFlight = await tx.campaignDelivery.count({
      where: { campaignId, status: "PROCESSING" },
    })
    return { cancelled: true, deliveries: deliveries.count, inFlight }
  })
}
