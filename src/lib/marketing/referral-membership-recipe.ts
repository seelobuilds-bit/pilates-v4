// Ready-made automatic email (Nov 2026): a membership offer for people who came through a friend's
// refer-a-friend link or an affiliate link. It is an ordinary "Joins a Segment" automation built
// from existing pieces, so nothing about sending, consent or results is special:
// - it watches one of the ready-made "Came through a friend or affiliate ... no membership yet"
//   groups, so it starts after their first class (or when they sign up) plus the step's delay;
// - the worker skips every unsent step once someone has left the group, and buying a membership
//   takes them out of it ("Client left the segment"), so it stops as soon as they buy one;
// - the button is the studio's own offer link or a /book?promo=CODE link, which the shared
//   "booked from this email" rule (email-attribution.ts) already reads from automation steps;
// - like every new automation it is saved as a draft and only sends once the studio switches it on.
// Pure (no database): the automation builder page and the logic tests both load it.

import {
  CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET,
  CAME_THROUGH_NO_MEMBERSHIP_PRESET,
  type CameThroughPreset,
} from "@/lib/segment-came-through"
import type { MarketingEmailBuilderDocument } from "@/lib/marketing-message-preview"

export const REFERRAL_MEMBERSHIP_RECIPE_KEY = "referral-membership"

export const REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID = "membership-offer-button"

export type ReferralMembershipTiming = "first_class" | "signup"

export const REFERRAL_MEMBERSHIP_TIMINGS: ReadonlyArray<{
  value: ReferralMembershipTiming
  label: string
  description: string
  group: CameThroughPreset
  delayDays: number
}> = [
  {
    value: "first_class",
    label: "After their first class",
    description: "Sends the day after their first class, if they still have no membership.",
    group: CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET,
    delayDays: 1,
  },
  {
    value: "signup",
    label: "A few days after they join",
    description: "Sends 3 days after they make their account, if they still have no membership.",
    group: CAME_THROUGH_NO_MEMBERSHIP_PRESET,
    delayDays: 3,
  },
]

export function referralMembershipTiming(value: string | null | undefined) {
  return REFERRAL_MEMBERSHIP_TIMINGS.find((timing) => timing.value === value) || REFERRAL_MEMBERSHIP_TIMINGS[0]
}

type GroupRules = {
  operator?: string | null
  conditions?: ReadonlyArray<{ field: string; operator: string; value?: string | number | null }> | null
}
export type ReferralMembershipGroupOption = { id: string; name: string; rules?: GroupRules | null }

const ruleKey = (condition: { field: string; operator: string; value?: string | number | null }) =>
  `${condition.field}|${condition.operator}|${condition.value == null ? "" : String(condition.value).trim()}`

/**
 * True only when a group really does what the ready-made group for this timing does: an "all of
 * these" group that has every one of its rules, including "came through a friend or affiliate" AND
 * "has no membership, not even a paused one". Extra rules only narrow an "all" group, so they are
 * fine. A group that matches partly (same name but a rule missing or changed, or "any of these")
 * could email people who already have a membership, so it is never picked by itself.
 */
export function isReferralMembershipGroup(rules: GroupRules | null | undefined, timing: ReferralMembershipTiming) {
  if (!rules || rules.operator !== "AND" || !Array.isArray(rules.conditions)) return false
  const have = new Set(rules.conditions.map(ruleKey))
  return referralMembershipTiming(timing).group.rules.conditions.every((condition) => have.has(ruleKey(condition)))
}

/** The studio's ready-made group for this timing: same name and the full set of rules, or none. */
export function findReferralMembershipGroup<T extends ReferralMembershipGroupOption>(
  segments: readonly T[],
  timing: ReferralMembershipTiming
): T | null {
  const name = referralMembershipTiming(timing).group.name.toLowerCase()
  return (
    segments.find((segment) => segment.name.trim().toLowerCase() === name && isReferralMembershipGroup(segment.rules, timing)) || null
  )
}

/** A group with the ready-made name whose rules were changed, so the set-up box can say why it isn't picked. */
export function findChangedReferralMembershipGroup<T extends ReferralMembershipGroupOption>(
  segments: readonly T[],
  timing: ReferralMembershipTiming
): T | null {
  const name = referralMembershipTiming(timing).group.name.toLowerCase()
  return (
    segments.find((segment) => segment.name.trim().toLowerCase() === name && !isReferralMembershipGroup(segment.rules, timing)) || null
  )
}

/**
 * The groups the automation watches after the studio picks a timing: that timing's ready-made group,
 * or nothing when they don't have it yet (so the previous timing's group is never left selected).
 */
export function referralMembershipSegmentIds(segments: readonly ReferralMembershipGroupOption[], timing: ReferralMembershipTiming) {
  const group = findReferralMembershipGroup(segments, timing)
  return group ? [group.id] : []
}

/** What the builder fills in. Saved as a draft: it never sends until the studio switches it on. */
export const REFERRAL_MEMBERSHIP_AUTOMATION_DEFAULTS = {
  name: "Membership offer for friends and affiliate sign-ups",
  trigger: "SEGMENT_JOINED" as const,
  // Booking a class must not stop it: the whole point is to follow up after classes. Buying a
  // membership stops it instead, by taking them out of the group.
  stopOnBooking: false,
  stopOnReply: true,
  repeatOnRejoin: false,
  subject: "{firstName}, a little welcome offer for you",
  preheader: "Make your classes a regular thing",
}

/** A discount code as a booking link, so checkout fills the code in and results can count it. */
export function referralMembershipCodeLink(input: { origin: string; subdomain: string; code: string }) {
  const origin = input.origin.replace(/\/+$/, "")
  return `${origin}/${encodeURIComponent(input.subdomain.trim())}/book?promo=${encodeURIComponent(input.code.trim().toUpperCase())}`
}

/** The warm default email. The studio can change every word in the builder. */
export function buildReferralMembershipEmail(offerUrl?: string | null): MarketingEmailBuilderDocument {
  return {
    version: 1,
    settings: { showHeader: true, showLogo: true, showFooter: true, headerAlign: "left" },
    blocks: [
      {
        id: "heading-1",
        type: "heading",
        content: "So glad you found us, {firstName}",
        align: "left",
        spacingY: 18,
      },
      {
        id: "text-1",
        type: "text",
        content:
          "Hi {firstName},\n\nThank you for joining us at {studioName}. Whoever sent you our way has great taste, and we hope you're enjoying it as much as we enjoy having you.\n\nIf you'd like to make your classes a regular thing, a membership is the easiest way to keep coming, and it works out better value than paying class by class. As a little welcome, we've put together an offer just for you.",
        align: "left",
        spacingY: 18,
      },
      {
        id: REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID,
        type: "button",
        label: "See your membership offer",
        url: offerUrl?.trim() || "{bookingLink}",
        align: "left",
        spacingY: 22,
      },
      {
        id: "text-2",
        type: "text",
        content: "Any questions at all, just reply to this email and we'll help you pick what suits you best.\n\nSee you in the studio soon,\n{studioName}",
        align: "left",
        spacingY: 18,
      },
    ],
  }
}

/**
 * Points the email's offer button at the chosen offer link or code link, keeping any words the
 * studio already changed. If they removed the button, a new one is added after the first text.
 */
export function setReferralMembershipOfferUrl(document: MarketingEmailBuilderDocument, offerUrl: string | null): MarketingEmailBuilderDocument {
  const url = offerUrl?.trim() || "{bookingLink}"
  const index = document.blocks.findIndex((block) => block.id === REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID)
  if (index >= 0) {
    return { ...document, blocks: document.blocks.map((block, at) => (at === index ? { ...block, url } : block)) }
  }
  const button = buildReferralMembershipEmail(url).blocks.find((block) => block.id === REFERRAL_MEMBERSHIP_OFFER_BUTTON_ID)!
  const firstText = document.blocks.findIndex((block) => block.type === "text")
  const blocks = [...document.blocks]
  blocks.splice(firstText >= 0 ? firstText + 1 : blocks.length, 0, button)
  return { ...document, blocks }
}

/**
 * An offer link limited to "people sent this offer" only lets in campaign recipients and the groups
 * chosen on the offer. Automatic emails don't record recipients, so the watched group must be one
 * of the offer's groups or the people emailed can't use it.
 */
export function offerBlocksGroup(offer: { audience?: string | null; segmentIds?: readonly string[] | null }, groupId: string | null) {
  if (offer.audience !== "RECIPIENTS") return false
  return !groupId || !(offer.segmentIds || []).includes(groupId)
}
