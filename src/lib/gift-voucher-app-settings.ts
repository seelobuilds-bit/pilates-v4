import { isGiftableCreditMode, type GiftCreditConfig } from "./gift-credit-config"

/**
 * What the phone apps need to sell a gift voucher in the app instead of opening the booking page.
 *
 * The apps pay for a gift through the very same route the booking page uses
 * (`create-credit-purchase-intent` with `purchaseFor: "gift"`, then `confirm-credit-purchase`),
 * so the charge, the gift code, the emails, the reports and the webhooks are the web's own.
 * This only tells the apps which of the studio's credit offers can be gifted and whether a
 * personal message is allowed. The server re-checks every rule when the gift is bought.
 *
 * Missing from older servers: the apps then keep linking out to the booking page.
 */
export type AppGiftVoucherSettings = {
  inApp: true
  singleCredits: boolean
  classPacks: boolean
  personalMessage: boolean
  claimExpiresAfterDays: number | null
}

export function appGiftVoucherSettings(config: GiftCreditConfig): AppGiftVoucherSettings | null {
  if (!config.enabled || !(config.allowSingleCredits || config.allowClassPacks)) return null
  return {
    inApp: true,
    singleCredits: config.allowSingleCredits,
    classPacks: config.allowClassPacks,
    personalMessage: config.allowPersonalMessage,
    claimExpiresAfterDays: config.claimExpiresAfterDays,
  }
}

/**
 * The apps' filter over the credits catalogue, written once here so the regression test pins the
 * same rule the route enforces: single credits and class packs the studio allows, never a
 * membership, an intro offer, or an auto-renewing purchase.
 */
export function isAppGiftableOffer(
  config: GiftCreditConfig,
  option: { bookingType: string; recurring?: boolean }
) {
  if (option.recurring === true) return false
  return isGiftableCreditMode(config, option.bookingType)
}
