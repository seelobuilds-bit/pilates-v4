import { db } from "./db"
import type { OwnerReportRange } from "./owner-report-helpers"
import {
  buildReferralReport,
  type ReferralReportFriendRow,
  type ReferralReportPaymentRow,
  type ReferralReportRewardRow,
} from "./referral-reports-logic"

// Loads the Refer a friend report for one studio and one period. Read-only. Callers catch
// isMissingReferralTable (from referrals.ts) when the database update has not been run.

const LIVE_BOOKING_STATUSES = ["CONFIRMED", "COMPLETED", "NO_SHOW"] as const
const PAID_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED"] as const
const ID_CHUNK = 1000
/** Safety cap: no studio has anywhere near this many friends joining in a year. */
export const REFERRAL_REPORT_MAX_FRIENDS = 10000

const PERSON = { select: { id: true, firstName: true, lastName: true, email: true } } as const

function chunk<T>(values: readonly T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size))
  return chunks
}

export async function loadReferralReport(input: {
  studioId: string
  range: OwnerReportRange
  studioCurrency: string
  timeZone: string
  friendLimit?: number
}) {
  const { studioId, range } = input
  const period = { gte: range.start, lt: range.end }

  const [friends, rewardRows, linkTotals, linksCreatedInPeriod] = await Promise.all([
    db.clientReferral.findMany({
      where: { studioId, joinedAt: period },
      orderBy: { joinedAt: "desc" },
      take: REFERRAL_REPORT_MAX_FRIENDS,
      select: { id: true, status: true, joinedAt: true, referrer: PERSON, referred: PERSON },
    }),
    db.clientReferralReward.findMany({
      where: { studioId, createdAt: period },
      orderBy: { createdAt: "desc" },
      take: REFERRAL_REPORT_MAX_FRIENDS,
      select: {
        id: true,
        createdAt: true,
        client: PERSON,
        promotion: {
          select: {
            redemptions: {
              where: { status: "REDEEMED", studioId },
              select: { discountAmountMinor: true, currency: true, redeemedAt: true },
            },
          },
        },
      },
    }),
    db.clientReferralLink.aggregate({ where: { studioId }, _count: { _all: true }, _sum: { opens: true } }),
    db.clientReferralLink.count({ where: { studioId, createdAt: period } }),
  ])

  const friendIds = [...new Set(friends.map((friend) => friend.referred.id))]
  const bookedFriendIds = new Set<string>()
  const payments: ReferralReportPaymentRow[] = []
  for (const ids of chunk(friendIds, ID_CHUNK)) {
    const [booked, paid] = await Promise.all([
      // Counted in the database: one row per friend who has a live booking.
      db.booking.groupBy({
        by: ["clientId"],
        where: { studioId, clientId: { in: ids }, isPrimarySeat: true, status: { in: [...LIVE_BOOKING_STATUSES] } },
        _count: { _all: true },
      }),
      db.payment.findMany({
        where: { studioId, clientId: { in: ids }, status: { in: [...PAID_STATUSES] } },
        select: {
          id: true,
          clientId: true,
          status: true,
          origin: true,
          currency: true,
          amount: true,
          amountMinor: true,
          description: true,
          createdAt: true,
          settledAt: true,
          bookingSettlementPlan: true,
          // As in loadFriendPayments (referral-split-test.ts): a special offer reads as one.
          specialOfferRedemption: { select: { id: true } },
          refunds: { where: { status: "SUCCEEDED" }, select: { amountMinor: true } },
        },
      }),
    ])
    for (const row of booked) bookedFriendIds.add(row.clientId)
    for (const payment of paid) {
      payments.push({
        id: payment.id,
        clientId: payment.clientId,
        status: payment.status,
        origin: payment.origin,
        currency: payment.currency,
        amount: payment.amount,
        amountMinor: payment.amountMinor,
        refundsMinor: payment.refunds.map((refund) => refund.amountMinor),
        at: payment.settledAt || payment.createdAt,
        description: payment.description,
        plan: payment.bookingSettlementPlan,
        fromSpecialOffer: Boolean(payment.specialOfferRedemption),
      })
    }
  }

  const friendRows: ReferralReportFriendRow[] = friends.map((friend) => ({
    id: friend.id,
    status: friend.status,
    joinedAt: friend.joinedAt,
    referrer: friend.referrer,
    referred: friend.referred,
  }))
  const rewards: ReferralReportRewardRow[] = rewardRows.map((reward) => ({
    id: reward.id,
    member: reward.client,
    createdAt: reward.createdAt,
    uses: reward.promotion.redemptions.map((use) => ({
      discountMinor: use.discountAmountMinor,
      currency: use.currency,
      redeemedAt: use.redeemedAt,
    })),
  }))

  return buildReferralReport(
    {
      studioCurrency: input.studioCurrency,
      timeZone: input.timeZone,
      friends: friendRows,
      bookedFriendIds,
      payments,
      rewards,
      links: {
        total: linkTotals._count._all,
        createdInPeriod: linksCreatedInPeriod,
        opensAllTime: linkTotals._sum.opens || 0,
      },
    },
    { friendLimit: input.friendLimit }
  )
}
