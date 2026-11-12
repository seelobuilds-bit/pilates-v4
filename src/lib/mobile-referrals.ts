import type { loadMemberReferralSummary } from "./referrals"

// Refer a friend in the members' phone apps: turns the same summary the website's box uses into
// ready-to-show text, so the apps hold no reward logic. No database access here.

type MemberReferralSummary = Awaited<ReturnType<typeof loadMemberReferralSummary>>

export type MobileReferralReward = {
  id: string
  code: string
  description: string
  expiresLabel: string
  used: boolean
}

export type MobileReferralResponse =
  | { live: false }
  | {
      live: true
      /** The member's link; null until they open Refer a friend (POST makes it, GET never does). */
      code: string | null
      url: string | null
      /** The studio's message with its name filled in, without the link (as the website's Share). */
      shareMessage: string
      /** The message and the link together, ready for the share sheet (as the website's WhatsApp button); null with no link. */
      shareText: string | null
      offerSentence: string
      friendsJoined: number
      friendsCounted: number
      friendsLabel: string
      /** One line under "Your rewards". */
      rewardsHint: string
      rewards: MobileReferralReward[]
    }

export const MOBILE_REFERRALS_REWARDS_HINT = "Use a code when you book."

export const MOBILE_REFERRALS_NOT_LIVE: MobileReferralResponse = { live: false }

/** Same fill as the website's box: the studio's name goes into the share message. */
export function fillReferralShareMessage(shareMessage: string, studioName: string) {
  return shareMessage.replace(/\{\{\s*studioName\s*\}\}/g, studioName)
}

export function toMobileReferralResponse(summary: MemberReferralSummary, studioName: string): MobileReferralResponse {
  if (!summary.enabled) return MOBILE_REFERRALS_NOT_LIVE
  const shareMessage = fillReferralShareMessage(summary.shareMessage, studioName).trim()
  const url = summary.link?.url ?? null
  return {
    live: true,
    code: summary.link?.code ?? null,
    url,
    shareMessage,
    shareText: url ? (shareMessage ? `${shareMessage} ${url}` : url) : null,
    offerSentence: summary.offer,
    friendsJoined: summary.friendsJoined,
    friendsCounted: summary.friendsCounted,
    friendsLabel: `Friends joined: ${summary.friendsJoined}`,
    rewardsHint: MOBILE_REFERRALS_REWARDS_HINT,
    // A code that ran out unused can't be used any more, so it is left out (the website hides it too).
    // A used one stays, marked used, so the member sees what they got.
    rewards: summary.rewards
      .filter((reward) => reward.used || !reward.expired)
      .map((reward) => ({
        id: reward.id,
        code: reward.code,
        description: reward.description,
        expiresLabel: reward.expiresAt ? `Use by ${reward.expiryLabel}` : "No end date",
        used: reward.used,
      })),
  }
}
