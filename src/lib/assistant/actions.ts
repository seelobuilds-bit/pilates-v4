import { z } from "zod"
import { db } from "@/lib/db"
import { describeSegmentCondition, evaluateSegmentRulesForStudio, serializeSegmentRules, type SegmentRules } from "@/lib/segments"

// Things Breeze prepares for the owner to approve. The rule that never bends: Breeze can only
// PROPOSE. A proposal is a row here and a card in the chat; no client group, campaign or email
// exists until the owner presses Approve, and that press is an ordinary signed-in request that
// Breeze has no way to make. Even then a campaign is created as a draft: sending stays the
// owner's own click on the campaign page.

/** The client-group rules Breeze may use: a plain subset of what Marketing > Client groups offers. */
const RULE_FIELDS = {
  bookingsLast30Days: { operators: ["gte", "lte", "eq", "between"], value: "number" },
  total_bookings: { operators: ["gte", "lte", "between"], value: "number" },
  daysSinceLastBooking: { operators: ["gte", "lte"], value: "number" },
  last_booking: { operators: ["within_days", "not_within_days"], value: "number" },
  signup_date: { operators: ["within_days", "not_within_days"], value: "number" },
  credits: { operators: ["gte", "lte", "eq"], value: "number" },
  email_opened: { operators: ["opened_recent", "not_opened_recent"], value: "number" },
  status: { operators: ["eq"], value: "status" },
} as const

type RuleField = keyof typeof RULE_FIELDS

export const CampaignProposalSchema = z.object({
  groupName: z.string().trim().min(2).max(80),
  match: z.enum(["all", "any"]),
  conditions: z
    .array(z.object({ field: z.string(), operator: z.string(), value: z.string().trim().min(1).max(40) }))
    .min(1)
    .max(6),
  campaignName: z.string().trim().min(2).max(100),
  subject: z.string().trim().min(2).max(140),
  body: z.string().trim().min(20).max(4000),
})

export type CampaignProposal = z.infer<typeof CampaignProposalSchema>

export const CAMPAIGN_PROPOSAL_JSON_SCHEMA = {
  type: "object",
  properties: {
    groupName: { type: "string", description: "A short, plain name for the client group, such as 'Best customers' or 'Gone quiet (6 weeks)'." },
    match: { type: "string", enum: ["all", "any"], description: "all: a client must meet every rule. any: one rule is enough." },
    conditions: {
      type: "array",
      description:
        "1 to 6 rules. Fields and their operators: bookingsLast30Days (gte, lte, eq, between); total_bookings (gte, lte, between); " +
        "daysSinceLastBooking (gte, lte); last_booking (within_days, not_within_days); signup_date (within_days, not_within_days); " +
        "credits (gte, lte, eq); email_opened (opened_recent, not_opened_recent: a number of days); status (eq: active or inactive). " +
        "Values are whole numbers as text ('8'), or 'low-high' for between ('4-8').",
      items: {
        type: "object",
        properties: { field: { type: "string" }, operator: { type: "string" }, value: { type: "string" } },
        required: ["field", "operator", "value"],
      },
    },
    campaignName: { type: "string", description: "The campaign's name in the owner's campaign list." },
    subject: { type: "string", description: "The email's subject line." },
    body: {
      type: "string",
      description:
        "The email itself, plain text with blank lines between paragraphs, in the studio's own warm voice. You may use {firstName}, {studioName} and {bookingLink}. No invented prices, offers or dates: only what the owner told you.",
    },
  },
  required: ["groupName", "match", "conditions", "campaignName", "subject", "body"],
} as const

export type AssistantActionCard = {
  id: string
  kind: "campaign_draft"
  groupName: string
  rules: string[]
  match: "all" | "any"
  matching: number
  canEmail: number
  campaignName: string
  subject: string
  body: string
}

export class AssistantActionError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message)
    this.name = "AssistantActionError"
  }
}

/** Checked rules in the shape Marketing stores, or a plain-words problem for Breeze to fix. */
export function buildProposalRules(proposal: Pick<CampaignProposal, "match" | "conditions">): { ok: true; rules: SegmentRules } | { ok: false; problem: string } {
  const conditions: SegmentRules["conditions"] = []
  for (const condition of proposal.conditions) {
    const spec = RULE_FIELDS[condition.field as RuleField]
    if (!spec) return { ok: false, problem: `"${condition.field}" isn't a rule you can use. Use one of: ${Object.keys(RULE_FIELDS).join(", ")}.` }
    if (!(spec.operators as readonly string[]).includes(condition.operator)) {
      return { ok: false, problem: `"${condition.field}" can't use "${condition.operator}". It takes: ${spec.operators.join(", ")}.` }
    }
    const value = condition.value.trim().toLowerCase()
    if (spec.value === "status") {
      if (value !== "active" && value !== "inactive") return { ok: false, problem: 'status takes "active" or "inactive".' }
    } else if (condition.operator === "between") {
      if (!/^\d{1,5}\s*-\s*\d{1,5}$/.test(value)) return { ok: false, problem: `"between" takes two whole numbers like "4-8".` }
    } else if (!/^\d{1,5}$/.test(value)) {
      return { ok: false, problem: `"${condition.field}" takes a whole number.` }
    }
    conditions.push({ field: condition.field, operator: condition.operator, value })
  }
  return { ok: true, rules: { operator: proposal.match === "any" ? "OR" : "AND", conditions } }
}

function cardFrom(id: string, payload: StoredProposal): AssistantActionCard {
  return {
    id,
    kind: "campaign_draft",
    groupName: payload.proposal.groupName,
    rules: payload.rules.conditions.map((condition) => describeSegmentCondition(condition)),
    match: payload.proposal.match,
    matching: payload.matching,
    canEmail: payload.canEmail,
    campaignName: payload.proposal.campaignName,
    subject: payload.proposal.subject,
    body: payload.proposal.body,
  }
}

type StoredProposal = { proposal: CampaignProposal; rules: SegmentRules; matching: number; canEmail: number }

/** Works out who the rules match (a read), then stores the proposal. Creates nothing in Marketing. */
export async function proposeCampaign(owner: { studioId: string; userId: string }, conversationId: string, proposal: CampaignProposal) {
  const built = buildProposalRules(proposal)
  if (!built.ok) return built
  const evaluation = await evaluateSegmentRulesForStudio(owner.studioId, serializeSegmentRules(built.rules))
  const matching = evaluation.clients.length
  const canEmail = evaluation.clients.filter((client) => client.marketingEmailOptIn && client.isActive).length
  const payload: StoredProposal = { proposal, rules: built.rules, matching, canEmail }
  // A new proposal in the same chat replaces the one before it: one card to decide on at a time.
  await db.studioAssistantAction.updateMany({
    where: { studioId: owner.studioId, userId: owner.userId, conversationId, kind: "campaign_draft", status: "PENDING" },
    data: { status: "REPLACED", decidedAt: new Date() },
  })
  const row = await db.studioAssistantAction.create({
    data: { studioId: owner.studioId, userId: owner.userId, conversationId, kind: "campaign_draft", payload: JSON.parse(JSON.stringify(payload)) },
    select: { id: true },
  })
  return { ok: true as const, card: cardFrom(row.id, payload) }
}

/**
 * The owner pressed Approve. Makes the client group and the campaign as a DRAFT, exactly as the
 * Marketing pages would, and says where to open it. Nothing is sent: that is the campaign page's
 * own Send button. Safe to press twice: the second press returns the same campaign.
 */
export async function approveAction(owner: { studioId: string; userId: string }, actionId: string) {
  const action = await db.studioAssistantAction.findFirst({ where: { id: actionId, studioId: owner.studioId, userId: owner.userId } })
  if (!action) throw new AssistantActionError("That one can't be found.", 404)
  if (action.status === "APPROVED") {
    const done = action.result as { campaignId?: string } | null
    if (done?.campaignId) return { url: `/studio/marketing/campaigns/${done.campaignId}`, campaignId: done.campaignId }
  }
  if (action.status !== "PENDING") throw new AssistantActionError("That one has been replaced by a newer version. Ask Breeze to show it again.", 409)
  const payload = action.payload as unknown as StoredProposal
  const parsed = CampaignProposalSchema.safeParse(payload?.proposal)
  const built = parsed.success ? buildProposalRules(parsed.data) : null
  if (!parsed.success || !built?.ok) throw new AssistantActionError("That one can't be used any more. Ask Breeze to prepare it again.", 409)
  const rules = serializeSegmentRules(built.rules)
  // Counted again now, so the group shows today's number.
  const evaluation = await evaluateSegmentRulesForStudio(owner.studioId, rules)

  const campaignId = await db.$transaction(async (tx) => {
    // Only one press can win; a second sees the status has moved on.
    const claimed = await tx.studioAssistantAction.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "APPROVED", decidedAt: new Date() } })
    if (claimed.count !== 1) throw new AssistantActionError("That one is already being created. Give it a moment.", 409)
    const segment = await tx.segment.create({
      data: {
        studioId: owner.studioId,
        name: parsed.data.groupName,
        description: "Made with Breeze",
        rules,
        clientCount: evaluation.clients.length,
        lastCalculated: new Date(),
      },
      select: { id: true },
    })
    const campaign = await tx.campaign.create({
      data: {
        studioId: owner.studioId,
        name: parsed.data.campaignName,
        channel: "EMAIL",
        subject: parsed.data.subject,
        body: parsed.data.body,
        targetAll: false,
        segmentId: segment.id,
        // A draft: delivery is only ever armed by the campaign page's own Send.
        status: "DRAFT",
        targetSegments: { create: [{ segmentId: segment.id }] },
      },
      select: { id: true },
    })
    await tx.studioAssistantAction.update({ where: { id: action.id }, data: { result: { campaignId: campaign.id, segmentId: segment.id } } })
    return campaign.id
  })
  return { url: `/studio/marketing/campaigns/${campaignId}`, campaignId }
}

export async function dismissAction(owner: { studioId: string; userId: string }, actionId: string) {
  await db.studioAssistantAction.updateMany({
    where: { id: actionId, studioId: owner.studioId, userId: owner.userId, status: "PENDING" },
    data: { status: "DISMISSED", decidedAt: new Date() },
  })
}
