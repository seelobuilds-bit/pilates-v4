// "Came through a link" customer group rules (Nov 2026): people who found the studio through a
// member's refer-a-friend link, a teacher's Vault affiliate link or one of the studio's QR codes.
// Pure (no database), so the group builder screen and the logic tests can load it; the server
// loader lives in segment-came-through-sources.ts.

export const CAME_THROUGH_FIELD = "came_through"

/** Where a customer came from. One customer can have more than one. */
export type CameThroughSource = "friend" | "affiliate" | "qr_code"

export const CAME_THROUGH_OPTIONS = [
  { value: "friend", label: "a friend's refer-a-friend link", sources: ["friend"] },
  { value: "affiliate", label: "an affiliate link", sources: ["affiliate"] },
  { value: "friend_or_affiliate", label: "a friend or an affiliate link", sources: ["friend", "affiliate"] },
  { value: "qr_code", label: "a QR code", sources: ["qr_code"] },
  { value: "any_link", label: "a friend, an affiliate link or a QR code", sources: ["friend", "affiliate", "qr_code"] },
] as const satisfies ReadonlyArray<{ value: string; label: string; sources: readonly CameThroughSource[] }>

export type CameThroughValue = (typeof CAME_THROUGH_OPTIONS)[number]["value"]

export const CAME_THROUGH_OPERATORS = [
  { value: "is", label: "Came through" },
  { value: "is_not", label: "Did not come through" },
] as const

function optionFor(value: unknown) {
  const text = String(value ?? "").trim()
  return CAME_THROUGH_OPTIONS.find((option) => option.value === text) || null
}

/**
 * is = came through at least one of the chosen sources; is_not = came through none of them.
 * An unknown value never matches either way, so a half-built rule can't widen a group.
 */
export function matchesCameThroughCondition(
  sources: ReadonlySet<CameThroughSource> | null | undefined,
  operator: string,
  value: unknown
) {
  const option = optionFor(value)
  if (!option) return false
  const cameThrough = option.sources.some((source) => Boolean(sources?.has(source)))
  if (operator === "is") return cameThrough
  if (operator === "is_not") return !cameThrough
  return false
}

export function describeCameThroughCondition(condition: { operator: string; value?: string | number | null }) {
  const option = optionFor(condition.value)
  const label = option?.label || "a link"
  return condition.operator === "is_not" ? `Did not come through ${label}` : `Came through ${label}`
}

type PresetCondition = { field: string; operator: string; value: string | null }
export type CameThroughPreset = {
  key: string
  name: string
  description: string
  rules: { operator: "AND"; conditions: PresetCondition[] }
}

/**
 * "Membership: Has no membership, not even a paused one". The older "Does not have an active
 * membership" rule lets in people whose membership is paused, and studios' own groups already use
 * it, so it is left as it is. A membership offer must not go to someone who has only paused theirs,
 * so the ready-made no-membership groups below use this stricter rule instead.
 */
export const NO_MEMBERSHIP_AT_ALL_OPERATOR = "has_none"
export const NO_MEMBERSHIP_AT_ALL_LABEL = "Has no membership, not even a paused one"

export function matchesNoMembershipAtAll(membership: { hasActiveMembership: boolean; hasPausedMembership?: boolean }) {
  return !membership.hasActiveMembership && !membership.hasPausedMembership
}

const NO_MEMBERSHIP: PresetCondition = { field: "active_membership", operator: NO_MEMBERSHIP_AT_ALL_OPERATOR, value: null }
// Keep in sync with SEGMENT_ANY_CLASS_TYPE_VALUE in segments.ts (server-only).
const BEEN_TO_A_CLASS: PresetCondition = { field: "class_type", operator: "attended", value: "__any__" }

/** Ready-made group: friends who joined through a member's refer-a-friend link. */
export const CAME_THROUGH_FRIEND_PRESET: CameThroughPreset = {
  key: "came-through-friend",
  name: "Came through a friend",
  description: "Made their account through a member's refer-a-friend link.",
  rules: { operator: "AND", conditions: [{ field: CAME_THROUGH_FIELD, operator: "is", value: "friend" }] },
}

/** Ready-made group: people who joined an online course through a teacher's affiliate link. */
export const CAME_THROUGH_AFFILIATE_PRESET: CameThroughPreset = {
  key: "came-through-affiliate",
  name: "Came through an affiliate link",
  description: "Joined one of your online courses through a teacher's affiliate link.",
  rules: { operator: "AND", conditions: [{ field: CAME_THROUGH_FIELD, operator: "is", value: "affiliate" }] },
}

/** Ready-made group: people who made their account after scanning one of the studio's QR codes. */
export const CAME_THROUGH_QR_CODE_PRESET: CameThroughPreset = {
  key: "came-through-qr-code",
  name: "Came through a QR code",
  description: "Made their account after scanning one of your QR codes.",
  rules: { operator: "AND", conditions: [{ field: CAME_THROUGH_FIELD, operator: "is", value: "qr_code" }] },
}

/** Ready-made group: referred friends and affiliate sign-ups who don't have a membership yet. */
export const CAME_THROUGH_NO_MEMBERSHIP_PRESET: CameThroughPreset = {
  key: "came-through-no-membership",
  name: "Came through a friend or affiliate, no membership yet",
  description:
    "Came through a friend's refer-a-friend link or an affiliate link and doesn't have a membership, not even a paused one. They drop out as soon as they buy one.",
  rules: {
    operator: "AND",
    conditions: [{ field: CAME_THROUGH_FIELD, operator: "is", value: "friend_or_affiliate" }, NO_MEMBERSHIP],
  },
}

/** The same, once they have been to their first class (for the "after their first class" follow-up). */
export const CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET: CameThroughPreset = {
  key: "came-through-first-class-no-membership",
  name: "Came through a friend or affiliate, been to a class, no membership yet",
  description:
    "Came through a friend's refer-a-friend link or an affiliate link, has been to at least one class and doesn't have a membership, not even a paused one. They join after their first class and drop out as soon as they buy a membership.",
  rules: {
    operator: "AND",
    conditions: [{ field: CAME_THROUGH_FIELD, operator: "is", value: "friend_or_affiliate" }, BEEN_TO_A_CLASS, NO_MEMBERSHIP],
  },
}

/** The ready-made "how they found you" groups on the new-group screen, in display order. */
export const CAME_THROUGH_PRESETS: readonly CameThroughPreset[] = [
  CAME_THROUGH_FRIEND_PRESET,
  CAME_THROUGH_AFFILIATE_PRESET,
  CAME_THROUGH_NO_MEMBERSHIP_PRESET,
  CAME_THROUGH_FIRST_CLASS_NO_MEMBERSHIP_PRESET,
  CAME_THROUGH_QR_CODE_PRESET,
]
