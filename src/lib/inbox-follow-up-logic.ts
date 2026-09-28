// Rules behind the studio inbox follow-up tools (RRF-042): when a customer is waiting for a
// reply, what state a conversation is in and which filter it belongs to. Kept free of the
// database so the rules are tested on their own (scripts/tests/inbox-follow-up-logic.ts).

export const INBOX_FOLLOW_UP_STATUSES = ["open", "waiting", "done"] as const
export type InboxFollowUpStatus = (typeof INBOX_FOLLOW_UP_STATUSES)[number]

export const INBOX_FOLLOW_UP_STATUS_LABELS: Record<InboxFollowUpStatus, string> = {
  open: "Open",
  waiting: "Waiting on customer",
  done: "Done",
}

export const INBOX_OUTSIDE_REPLY_METHODS = [
  { value: "phone", label: "Phone call" },
  { value: "email", label: "Email from another account" },
  { value: "in_person", label: "In person" },
  { value: "social", label: "Social media message" },
  { value: "other", label: "Other" },
] as const
export type InboxOutsideReplyMethod = (typeof INBOX_OUTSIDE_REPLY_METHODS)[number]["value"]

export const INBOX_OUTSIDE_REPLY_NOTE_MAX_LENGTH = 1000

export const INBOX_FOLLOW_UP_FILTERS = ["needs_reply", "mine", "open", "waiting", "done", "all"] as const
export type InboxFollowUpFilter = (typeof INBOX_FOLLOW_UP_FILTERS)[number]

export function parseInboxFollowUpStatus(value: unknown): InboxFollowUpStatus | null {
  return typeof value === "string" && (INBOX_FOLLOW_UP_STATUSES as readonly string[]).includes(value)
    ? (value as InboxFollowUpStatus)
    : null
}

export function parseInboxOutsideReplyMethod(value: unknown): InboxOutsideReplyMethod | null {
  return INBOX_OUTSIDE_REPLY_METHODS.some((method) => method.value === value)
    ? (value as InboxOutsideReplyMethod)
    : null
}

export function describeInboxOutsideReplyMethod(value: string | null | undefined) {
  return INBOX_OUTSIDE_REPLY_METHODS.find((method) => method.value === value)?.label ?? "Other"
}

type MessageShape = {
  id: string
  direction: "INBOUND" | "OUTBOUND" | string
  channel: "CHAT" | "EMAIL" | "SMS" | string
  fromAddress?: string | null
  campaignId?: string | null
  automationId?: string | null
}

/**
 * A reply the message itself proves a person typed to this one customer: chat from the studio
 * inbox, the teacher inbox or the app, which is always one-to-one and sent from chat@….
 * Emails and texts carry no such sign (a class-wide email looks the same as a personal one),
 * so they count only through the reply record the one-to-one send routes keep on the
 * conversation (InboxConversation.lastReplyAt). Newsletters, automations and automatic
 * notices never count. The same test is written in SQL in src/lib/inbox-follow-up.ts.
 */
export function isStudioTypedMessage(message: MessageShape) {
  if (message.direction !== "OUTBOUND") return false
  if (message.campaignId || message.automationId) return false
  return message.channel === "CHAT" && (message.fromAddress || "").startsWith("chat@")
}

/** Label for an outgoing message that is not a studio reply, shown under it in the thread. */
export function describeAutomaticMessage(message: MessageShape) {
  if (message.direction !== "OUTBOUND" || isStudioTypedMessage(message)) return null
  if (message.campaignId) return "Marketing email, not counted as a reply"
  if (message.automationId) return "Automatic email, not counted as a reply"
  // Emails and texts sent by staff (msg_… ids and all texts) may be personal replies; those are
  // counted from the reply record, so they get no label either way.
  if (message.channel === "SMS") return null
  if (message.channel === "EMAIL" && message.id.startsWith("msg_")) return null
  return "Automatic message, not counted as a reply"
}

function latest(...dates: Array<Date | null | undefined>) {
  let result: Date | null = null
  for (const date of dates) {
    if (date && (!result || date.getTime() > result.getTime())) result = date
  }
  return result
}

export type InboxFollowUpInput = {
  /** When the customer wrote, newest first or in any order. */
  customerMessageTimes: readonly Date[]
  /** Latest one-to-one chat a studio person typed in CURRENT (see isStudioTypedMessage). */
  lastStudioMessageAt: Date | null
  /** Latest "Replied outside CURRENT" note. */
  lastOutsideReplyAt: Date | null
  state: {
    status: string
    statusChangedAt: Date | null
    lastReplyAt: Date | null
    assignedToUserId: string | null
  } | null
}

export type InboxFollowUp = {
  needsReply: boolean
  /** First customer message that has not been answered yet. */
  waitingSince: Date | null
  lastCustomerMessageAt: Date | null
  lastStudioReplyAt: Date | null
  /** null when the customer never wrote and nobody set a state (for example newsletters only). */
  status: InboxFollowUpStatus | null
  /** The customer wrote again after the conversation was marked waiting or done. */
  reopened: boolean
  assignedToUserId: string | null
}

export function resolveInboxFollowUp(input: InboxFollowUpInput): InboxFollowUp {
  const customerTimes = [...input.customerMessageTimes].sort((a, b) => a.getTime() - b.getTime())
  const lastCustomerMessageAt = customerTimes.at(-1) ?? null
  const state = input.state
  const explicitStatus = state?.statusChangedAt ? parseInboxFollowUpStatus(state.status) : null
  const lastStudioReplyAt = latest(input.lastStudioMessageAt, input.lastOutsideReplyAt, state?.lastReplyAt)
  // Marking a conversation "waiting on customer" or "done" also settles what came before it.
  const settledAt =
    explicitStatus === "waiting" || explicitStatus === "done"
      ? latest(lastStudioReplyAt, state?.statusChangedAt)
      : lastStudioReplyAt

  const unanswered = customerTimes.filter((time) => !settledAt || time.getTime() > settledAt.getTime())
  const needsReply = unanswered.length > 0

  let status: InboxFollowUpStatus | null = explicitStatus
  let reopened = false
  if (
    explicitStatus &&
    explicitStatus !== "open" &&
    lastCustomerMessageAt &&
    state?.statusChangedAt &&
    lastCustomerMessageAt.getTime() > state.statusChangedAt.getTime()
  ) {
    status = "open"
    reopened = true
  } else if (!explicitStatus && lastCustomerMessageAt) {
    status = "open"
  }

  return {
    needsReply,
    waitingSince: unanswered[0] ?? null,
    lastCustomerMessageAt,
    lastStudioReplyAt,
    status,
    reopened,
    assignedToUserId: state?.assignedToUserId ?? null,
  }
}

/** What a filter looks at: the server's result, or the copy the inbox page receives. */
export type InboxFollowUpFilterable = {
  needsReply: boolean
  status: InboxFollowUpStatus | null
  assignedToUserId?: string | null
  assignedTo?: { id: string } | null
}

export function matchesInboxFollowUpFilter(
  followUp: InboxFollowUpFilterable,
  filter: InboxFollowUpFilter,
  viewerUserId: string | null
) {
  if (filter === "all") return true
  if (filter === "needs_reply") return followUp.needsReply
  if (filter === "mine") {
    const assignee = followUp.assignedToUserId ?? followUp.assignedTo?.id ?? null
    return Boolean(viewerUserId) && assignee === viewerUserId
  }
  return followUp.status === filter
}

export function countInboxFollowUpFilters(
  followUps: readonly InboxFollowUpFilterable[],
  viewerUserId: string | null
) {
  const counts = Object.fromEntries(INBOX_FOLLOW_UP_FILTERS.map((filter) => [filter, 0])) as Record<InboxFollowUpFilter, number>
  for (const followUp of followUps) {
    for (const filter of INBOX_FOLLOW_UP_FILTERS) {
      if (matchesInboxFollowUpFilter(followUp, filter, viewerUserId)) counts[filter] += 1
    }
  }
  return counts
}

/** "5 minutes", "3 hours", "2 days", "3 weeks" for "Waiting 2 days". */
export function formatInboxWaitingTime(since: Date, now: Date = new Date()) {
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days} day${days === 1 ? "" : "s"}`
  const weeks = Math.floor(days / 7)
  if (days < 60) return `${weeks} weeks`
  const months = Math.floor(days / 30)
  return `${months} months`
}
