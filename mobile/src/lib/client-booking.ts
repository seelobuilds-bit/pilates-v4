import type { MobileScheduleItem, MobileBookingOption } from "../types/mobile"

export function bookingUsesCredit(item: MobileScheduleItem) {
  return item.classType.price > 0 && item.canBook === true &&
    ((item.availableCredits ?? 0) > 0 || !!item.futureMembershipPlanId?.trim())
}

export function purchaseConsent(option: MobileBookingOption, autoRenew: boolean) {
  const renewal = option.autoRenewAvailable && autoRenew
  const recurring = option.recurring || renewal
  return { autoRenew: renewal, recurringConsentAccepted: recurring, savePaymentMethod: !recurring && option.customerSavedMethodAvailable === true }
}

export const recurringDisclosure = "By continuing, you confirm: I authorise this studio to save my payment method and charge it automatically for future membership or auto-renewal payments until I cancel. I understand that cancelling stops future charges and does not reverse a completed billing period."
export const savedCardDisclosure = "By continuing, you confirm: Save this payment method with this studio for faster future purchases. You will still choose and confirm it at checkout, and this does not authorise automatic membership or other unattended charges."

export function formatOfferPrice(option: MobileBookingOption) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: option.currency.toUpperCase() }).format(option.price)
}
