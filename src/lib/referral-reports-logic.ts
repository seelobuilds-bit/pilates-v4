import { addMoney, csvDay, moneyCurrencies, toCsv, type MoneyByCurrency } from "./owner-report-helpers"
import { friendPurchaseKind } from "./referral-tiers"
import { classifyCustomerPurchase, type SegmentPurchaseCategory } from "./segment-purchases"

// Refer a friend report (Marketing > Offers > Refer a friend > Report). Pure: the loader in
// referral-reports.ts reads the rows, this file adds them up and makes the CSV files.
//
// What the period means, in one sentence for owners: friends who joined in the period and
// everything they have done since, plus rewards given in the period and whether they were used.
// Link opens are only kept as one running total per member link (no dates), so they are shown
// as "all time" and never as a number for the period.

export const REFERRAL_REPORT_FRIEND_ROWS = 200

export type ReferralPurchaseKind = SegmentPurchaseCategory

export const REFERRAL_PURCHASE_LABELS: Record<ReferralPurchaseKind, string> = {
  single: "Drop-in class",
  intro: "Intro offer",
  pack: "Class pack",
  membership: "Membership",
}

/** A friend's special offer (sold as a pack underneath) is shown as this, as it is for rewards. */
export const REFERRAL_SPECIAL_OFFER_LABEL = "Special offer"

export type ReferralReportPerson = { id: string; firstName: string; lastName: string; email: string }

export type ReferralReportFriendRow = {
  id: string
  status: string
  joinedAt: Date
  referrer: ReferralReportPerson
  referred: ReferralReportPerson
}

export type ReferralReportPaymentRow = {
  id: string
  clientId: string
  status: string
  origin: string | null
  currency: string
  amount: number
  amountMinor: number | null
  /** Successful refunds, in minor units. */
  refundsMinor: number[]
  at: Date
  description: string | null
  plan: unknown
  /** The payment came from a special offer (it has a SpecialOfferRedemption). */
  fromSpecialOffer?: boolean
}

export type ReferralReportRewardRow = {
  id: string
  member: ReferralReportPerson
  createdAt: Date
  /** Redeemed uses of the reward code (one at most, codes are one-use). */
  uses: Array<{ discountMinor: number; currency: string; redeemedAt: Date | null }>
}

export type ReferralReportInput = {
  studioCurrency: string
  timeZone: string
  friends: readonly ReferralReportFriendRow[]
  /** Friends (client ids) with at least one live booking. */
  bookedFriendIds: ReadonlySet<string>
  payments: readonly ReferralReportPaymentRow[]
  rewards: readonly ReferralReportRewardRow[]
  /** Running totals on member links (no dates are kept for opens). */
  links: { total: number; createdInPeriod: number; opensAllTime: number }
}

export type ReferralReferrerSummary = {
  memberId: string
  name: string
  email: string
  friendsJoined: number
  friendsBooked: number
  friendsPaid: number
  money: MoneyByCurrency
  rewardsEarned: number
  rewardsUsed: number
}

export type ReferralFriendSummary = {
  referralId: string
  friendId: string
  friendName: string
  friendEmail: string
  referrerId: string
  referrerName: string
  joinedAt: string
  status: string
  statusLabel: string
  booked: boolean
  paid: boolean
  firstPurchase: { kind: ReferralPurchaseKind; label: string; at: string } | null
  money: MoneyByCurrency
}

export type ReferralReport = {
  currency: string
  totals: {
    linksShared: number
    linksCreatedInPeriod: number
    linkOpensAllTime: number
    friendsJoined: number
    friendsBooked: number
    friendsPaid: number
    purchases: Record<ReferralPurchaseKind, number>
    friendsMoney: MoneyByCurrency
    rewardsGiven: number
    rewardsUsed: number
    rewardsCost: MoneyByCurrency
  }
  referrers: ReferralReferrerSummary[]
  friends: ReferralFriendSummary[]
  friendRowsHidden: number
}

export function referralPersonName(person: { firstName: string; lastName: string; email: string }) {
  return [person.firstName, person.lastName].map((part) => (part || "").trim()).filter(Boolean).join(" ") || person.email
}

export function referralStatusLabel(status: string) {
  if (status === "QUALIFIED") return "Counted, reward on its way"
  if (status === "REWARDED") return "Counted, reward given"
  return "Joined, not counted yet"
}

const text = (value: unknown) => (typeof value === "string" ? value : null)

function planRecord(plan: unknown) {
  return plan && typeof plan === "object" && !Array.isArray(plan) ? (plan as Record<string, unknown>) : null
}

/** Paid amount after successful refunds, in minor units (never below 0). */
export function referralPaymentNetMinor(payment: Pick<ReferralReportPaymentRow, "amount" | "amountMinor" | "refundsMinor">) {
  const gross =
    typeof payment.amountMinor === "number" && Number.isFinite(payment.amountMinor)
      ? Math.round(payment.amountMinor)
      : Number.isFinite(payment.amount)
        ? Math.round(payment.amount)
        : 0
  const refunded = payment.refundsMinor.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0)
  return Math.max(0, gross - refunded)
}

/** What the friend chose to buy, with the same rules as customer groups (gifts left out here). */
export function classifyReferralPurchase(payment: Pick<ReferralReportPaymentRow, "status" | "origin" | "plan">): ReferralPurchaseKind | null {
  const plan = planRecord(payment.plan)
  const kind = classifyCustomerPurchase({
    status: payment.status,
    origin: payment.origin,
    bookingType: text(plan?.bookingType),
    kind: text(plan?.kind),
    purchaseKind: text(plan?.purchaseKind),
    action: text(plan?.action),
  })
  return kind && kind !== "gift" ? kind : null
}

function purchaseName(payment: ReferralReportPaymentRow, kind: ReferralPurchaseKind) {
  const plan = planRecord(payment.plan)
  const benefit = planRecord(plan?.benefit)
  const name = text(benefit?.title)?.trim() || text(plan?.offerLabel)?.trim() || payment.description?.trim() || ""
  // Only the label changes: the purchase still counts under its own kind in the totals.
  const kindLabel = friendPurchaseKind(kind, Boolean(payment.fromSpecialOffer)) === "offer" ? REFERRAL_SPECIAL_OFFER_LABEL : REFERRAL_PURCHASE_LABELS[kind]
  return name && name.toLowerCase() !== kindLabel.toLowerCase() ? `${kindLabel}: ${name}` : kindLabel
}

export function buildReferralReport(input: ReferralReportInput, options: { friendLimit?: number } = {}): ReferralReport {
  const friendLimit = Math.max(0, options.friendLimit ?? REFERRAL_REPORT_FRIEND_ROWS)
  const friendIds = new Set(input.friends.map((friend) => friend.referred.id))
  const paymentsByFriend = new Map<string, ReferralReportPaymentRow[]>()
  const seenPayments = new Set<string>()
  for (const payment of input.payments) {
    if (!friendIds.has(payment.clientId) || seenPayments.has(payment.id)) continue
    if (payment.status !== "SUCCEEDED" && payment.status !== "PARTIALLY_REFUNDED") continue
    seenPayments.add(payment.id)
    paymentsByFriend.set(payment.clientId, [...(paymentsByFriend.get(payment.clientId) || []), payment])
  }

  const purchases: Record<ReferralPurchaseKind, number> = { single: 0, intro: 0, pack: 0, membership: 0 }
  const friendsMoney: MoneyByCurrency = {}
  const referrers = new Map<string, ReferralReferrerSummary>()
  const referrerFor = (person: ReferralReportPerson) => {
    const existing = referrers.get(person.id)
    if (existing) return existing
    const created: ReferralReferrerSummary = {
      memberId: person.id,
      name: referralPersonName(person),
      email: person.email,
      friendsJoined: 0,
      friendsBooked: 0,
      friendsPaid: 0,
      money: {},
      rewardsEarned: 0,
      rewardsUsed: 0,
    }
    referrers.set(person.id, created)
    return created
  }

  let friendsBooked = 0
  let friendsPaid = 0
  const friends: ReferralFriendSummary[] = []
  const sortedFriends = [...input.friends].sort((a, b) => b.joinedAt.getTime() - a.joinedAt.getTime() || a.id.localeCompare(b.id))
  for (const friend of sortedFriends) {
    const own = (paymentsByFriend.get(friend.referred.id) || []).sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))
    const money: MoneyByCurrency = {}
    let firstPurchase: ReferralFriendSummary["firstPurchase"] = null
    for (const payment of own) {
      const net = referralPaymentNetMinor(payment)
      if (net <= 0) continue
      addMoney(money, payment.currency, net)
      const kind = classifyReferralPurchase(payment)
      if (!kind) continue
      purchases[kind] += 1
      if (!firstPurchase) firstPurchase = { kind, label: purchaseName(payment, kind), at: payment.at.toISOString() }
    }
    const paid = Object.values(money).some((value) => value > 0)
    const booked = input.bookedFriendIds.has(friend.referred.id)
    if (paid) friendsPaid += 1
    if (booked) friendsBooked += 1
    for (const [currency, minor] of Object.entries(money)) addMoney(friendsMoney, currency, minor)

    const referrer = referrerFor(friend.referrer)
    referrer.friendsJoined += 1
    if (booked) referrer.friendsBooked += 1
    if (paid) referrer.friendsPaid += 1
    for (const [currency, minor] of Object.entries(money)) addMoney(referrer.money, currency, minor)

    friends.push({
      referralId: friend.id,
      friendId: friend.referred.id,
      friendName: referralPersonName(friend.referred),
      friendEmail: friend.referred.email,
      referrerId: friend.referrer.id,
      referrerName: referralPersonName(friend.referrer),
      joinedAt: friend.joinedAt.toISOString(),
      status: friend.status,
      statusLabel: referralStatusLabel(friend.status),
      booked,
      paid,
      firstPurchase,
      money,
    })
  }

  let rewardsUsed = 0
  const rewardsCost: MoneyByCurrency = {}
  for (const reward of input.rewards) {
    const referrer = referrerFor(reward.member)
    referrer.rewardsEarned += 1
    if (reward.uses.length > 0) {
      rewardsUsed += 1
      referrer.rewardsUsed += 1
    }
    for (const use of reward.uses) addMoney(rewardsCost, use.currency, use.discountMinor)
  }

  const studioCurrency = input.studioCurrency.toLowerCase()
  const referrerRows = [...referrers.values()].sort(
    (a, b) =>
      b.friendsPaid - a.friendsPaid ||
      b.friendsJoined - a.friendsJoined ||
      (b.money[studioCurrency] || 0) - (a.money[studioCurrency] || 0) ||
      b.rewardsEarned - a.rewardsEarned ||
      a.name.localeCompare(b.name)
  )

  return {
    currency: studioCurrency,
    totals: {
      linksShared: input.links.total,
      linksCreatedInPeriod: input.links.createdInPeriod,
      linkOpensAllTime: input.links.opensAllTime,
      friendsJoined: input.friends.length,
      friendsBooked,
      friendsPaid,
      purchases,
      friendsMoney,
      rewardsGiven: input.rewards.length,
      rewardsUsed,
      rewardsCost,
    },
    referrers: referrerRows,
    friends: friends.slice(0, friendLimit),
    friendRowsHidden: Math.max(0, friends.length - friendLimit),
  }
}

function moneyHeaders(label: string, currencies: readonly string[]) {
  return currencies.map((currency) => `${label} (${currency.toUpperCase()})`)
}

function moneyCells(money: MoneyByCurrency, currencies: readonly string[]) {
  return currencies.map((currency) => ({ amount: money[currency] || 0, currency }))
}

export function referralReferrersCsv(report: Pick<ReferralReport, "currency" | "referrers">) {
  const currencies = moneyCurrencies(report.currency, report.referrers.map((row) => row.money))
  return toCsv(
    ["Member", "Email", "Friends joined", "Friends who booked", "Friends who paid", ...moneyHeaders("Money from their friends", currencies), "Rewards earned", "Rewards used"],
    report.referrers.map((row) => [
      row.name,
      row.email,
      row.friendsJoined,
      row.friendsBooked,
      row.friendsPaid,
      ...moneyCells(row.money, currencies),
      row.rewardsEarned,
      row.rewardsUsed,
    ])
  )
}

export function referralFriendsCsv(friends: readonly ReferralFriendSummary[], options: { currency: string; timeZone: string }) {
  const currencies = moneyCurrencies(options.currency, friends.map((row) => row.money))
  return toCsv(
    ["Friend", "Friend email", "Referred by", "Joined", "Status", "Booked", "Paid", "First purchase", "First purchase date", ...moneyHeaders("Money spent", currencies)],
    friends.map((row) => [
      row.friendName,
      row.friendEmail,
      row.referrerName,
      csvDay(row.joinedAt, options.timeZone),
      row.statusLabel,
      row.booked ? "Yes" : "No",
      row.paid ? "Yes" : "No",
      row.firstPurchase?.label || "Nothing yet",
      csvDay(row.firstPurchase?.at, options.timeZone),
      ...moneyCells(row.money, currencies),
    ])
  )
}
