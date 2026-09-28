// Events in the phone apps, including the versions already in the app stores: no in-app booking,
// no "Book with 1 credit", and no "0 credits at <location>" line when credits can't pay. The app
// goes straight to the web event checkout (canCheckoutOnWeb), which charges the event's own price.

export const EVENT_BOOKING_ACTION_LABEL = "Book event"
export const EVENT_BOOKING_ACTION_DESCRIPTION = "Events are booked at their own price on the booking page."

type MobileBookingAction = {
  availableCredits?: number
  futureMembershipCreditAvailable: boolean
  futureMembershipPlanId: string | null
  canBook: boolean
  canCheckoutOnWeb: boolean
  canCheckoutInApp: boolean
  bookingActionLabel: string | null
  bookingActionDescription: string | null
}

export function applyEventToMobileBookingAction<T extends MobileBookingAction>(
  action: T,
  event: { isEvent: boolean; creditsCanPay: boolean; open: boolean }
): T {
  if (!event.isEvent) return action
  return {
    ...action,
    // Left out (undefined is dropped from the JSON), so the apps hide the credits line.
    availableCredits: event.creditsCanPay ? action.availableCredits : undefined,
    futureMembershipCreditAvailable: false,
    futureMembershipPlanId: null,
    canBook: false,
    canCheckoutOnWeb: event.open,
    canCheckoutInApp: false,
    bookingActionLabel: event.open ? EVENT_BOOKING_ACTION_LABEL : null,
    bookingActionDescription: event.open ? EVENT_BOOKING_ACTION_DESCRIPTION : null,
  }
}
