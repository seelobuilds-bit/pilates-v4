import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function read(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), "utf8")
}

function run() {
  const scheduleRoute = read("src/app/api/mobile/schedule/route.ts")
  assert.match(scheduleRoute, /function resolveClientBookingAction/)
  assert.match(scheduleRoute, /availableCredits: params\.clientCredits/)
  assert.match(scheduleRoute, /canBook && isPaidClass \? "Use 1 credit"/)
  assert.match(scheduleRoute, /Pay by card/)
  assert.match(scheduleRoute, /No class credits available\. Continue to payment to book/)
  assert.match(scheduleRoute, /getClientCreditSummary/)
  assert.match(scheduleRoute, /createClientCreditSnapshot/)
  assert.match(scheduleRoute, /creditSnapshot:/)
  assert.match(scheduleRoute, /mobileBookingOptions/)
  assert.match(scheduleRoute, /applyClientBookingEligibility/)
  assert.match(scheduleRoute, /bookingType === "intro"/)
  assert.match(scheduleRoute, /creditByLocation/)
  assert.match(scheduleRoute, /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"\] \}/)
  assert.match(
    scheduleRoute,
    /futureMembershipPlanId:[\s\S]*futureMembershipCredit\?\.planId \|\| null/,
  )

  const scheduleBookRoute = read("src/app/api/mobile/schedule/book/route.ts")
  assert.match(scheduleBookRoute, /tryBookPaidClassWithSavedCard/)
  assert.match(scheduleBookRoute, /requireCustomerCardOnFilePaymentMethod/)
  assert.match(scheduleBookRoute, /collectionMethod: "CARD_ON_FILE"/)
  assert.match(scheduleBookRoute, /createMobilePaymentSheet/)
  assert.match(scheduleBookRoute, /presentPaymentSheet \|\| selection\.bookingType === "intro"/)
  assert.match(scheduleBookRoute, /recurringPaymentRequested && savePaymentMethod/)
  assert.match(scheduleBookRoute, /providerCustomerSavedMethodTermsHash/)
  assert.match(scheduleBookRoute, /providerRecurringConsentTermsHash/)
  assert.match(scheduleBookRoute, /requiresPaymentSheet: true/)
  assert.match(scheduleBookRoute, /resolveStripePaymentRoute\(studio, \{[\s\S]*locationId: classSession\.locationId/)
  assert.doesNotMatch(scheduleBookRoute, /Paid classes must be booked on web checkout for now/)
  assert.match(scheduleBookRoute, /rawFutureMembershipPlanId/)
  assert.match(scheduleBookRoute, /MOBILE_FUTURE_MEMBERSHIP_PLAN_ID_PATTERN\.test\(futureMembershipPlanId\)/)
  assert.match(
    scheduleBookRoute,
    /!futureMembershipPreview \|\| futureMembershipPreview\.planId !== futureMembershipPlanId/,
  )
  assert.match(
    scheduleBookRoute,
    /futureMembershipReservation\.planId !== futureMembershipPlanId[\s\S]*throw new Error\(MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR\)/,
  )
  assert.match(
    scheduleBookRoute,
    /if \(!creditUpdate\.ok\) \{\s*throw new Error\(MOBILE_CREDIT_UNAVAILABLE_ERROR\)/,
  )
  assert.doesNotMatch(
    scheduleBookRoute,
    /if \(!creditUpdate\.ok\) \{\s*return \{ kind: "NO_CREDIT"/,
  )
  assert.match(
    scheduleBookRoute,
    /message === MOBILE_FUTURE_MEMBERSHIP_UNAVAILABLE_ERROR[\s\S]*message === MOBILE_CREDIT_UNAVAILABLE_ERROR[\s\S]*status: 400/,
  )

  const scheduleConfirmPaymentRoute = read("src/app/api/mobile/schedule/confirm-payment/route.ts")
  assert.match(scheduleConfirmPaymentRoute, /stripe\.paymentIntents\.retrieve/)
  assert.match(scheduleConfirmPaymentRoute, /getStripeRequestOptions\(runtime\)/)
  assert.match(scheduleConfirmPaymentRoute, /lockClassSession/)
  assert.match(scheduleConfirmPaymentRoute, /reservePaymentRefundAttempt/)
  assert.match(scheduleConfirmPaymentRoute, /executeReservedPaymentRefund/)
  assert.doesNotMatch(scheduleConfirmPaymentRoute, /stripe\.refunds\.create/)

  const scheduleDetailRoute = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
  assert.match(scheduleDetailRoute, /function resolveClientBookingAction/)
  assert.match(scheduleDetailRoute, /availableCredits: params\.clientCredits/)
  assert.match(scheduleDetailRoute, /canBook && isPaidClass \? "Use 1 credit"/)
  assert.match(scheduleDetailRoute, /Pay by card/)
  assert.match(scheduleDetailRoute, /No class credits available\. Continue to payment to book/)
  assert.match(scheduleDetailRoute, /getClientCreditBalance/)
  assert.match(
    scheduleDetailRoute,
    /futureMembershipPlanId:[\s\S]*futureMembershipCredit\?\.planId \|\| null/,
  )

  const scheduleListScreen = read("mobile/app/(app)/schedule.tsx")
  assert.match(scheduleListScreen, /item\.bookingActionDescription/)
  assert.match(scheduleListScreen, /item\.canBook \?/)
  assert.match(scheduleListScreen, /item\.canCheckoutOnWeb \?/)
  assert.match(scheduleListScreen, /useCredit,[\s\S]*futureMembershipPlanId/)
  assert.match(scheduleListScreen, /item\.futureMembershipPlanId \|\| null/)
  assert.doesNotMatch(scheduleListScreen, /isPaidClass \? \(/)

  const scheduleDetailScreen = read("mobile/app/(app)/schedule/[sessionId].tsx")
  assert.match(scheduleDetailScreen, /data\.canCheckoutOnWeb && !data\.canBook/)
  assert.match(scheduleDetailScreen, /Credits available/)
  assert.match(scheduleDetailScreen, /data\.bookingActionLabel/)
  assert.match(scheduleDetailScreen, /useCredit:\s*data\.session\.classType\.price > 0/)
  assert.match(scheduleDetailScreen, /futureMembershipPlanId: data\.futureMembershipPlanId \|\| null/)

  const mobileTypes = read("mobile/src/types/mobile.ts")
  assert.match(mobileTypes, /availableCredits\?: number/)
  assert.match(mobileTypes, /futureMembershipPlanId\?: string \| null/)
  assert.match(mobileTypes, /bookingActionLabel\?: string \| null/)
  assert.match(mobileTypes, /bookingActionDescription\?: string \| null/)

  const mobileApi = read("mobile/src/lib/api.ts")
  assert.match(mobileApi, /options: \{[\s\S]*useCredit: boolean[\s\S]*futureMembershipPlanId\?: string \| null/)
  assert.match(mobileApi, /useCredit: options\.useCredit/)
  assert.match(mobileApi, /futureMembershipPlanId: options\.futureMembershipPlanId \|\| null/)

  const nativeClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
  assert.match(nativeClient, /requiresPaymentSheet: Bool\?/)
  assert.match(nativeClient, /MobileBookingPaymentSheet/)
  assert.match(nativeClient, /confirmPaymentSheetBooking/)
  assert.match(nativeClient, /availableCredits: Int\?/)
  assert.match(nativeClient, /futureMembershipPlanId: String\?/)
  assert.match(nativeClient, /bookingActionLabel: String\?/)
  assert.match(nativeClient, /bookingActionDescription: String\?/)
  assert.match(nativeClient, /creditSnapshot: MobileClientCreditSnapshot\?/)
  assert.match(nativeClient, /bookingOptions: \[MobileBookingOption\]\?/)
  assert.match(
    nativeClient,
    /func bookClass\([\s\S]*classSessionId: String,[\s\S]*useCredit: Bool,[\s\S]*futureMembershipPlanId: String\?,[\s\S]*paymentAttemptId: String,[\s\S]*requireProviderCheckout: Bool[\s\S]*?\) async throws -> MobileBookingMutationResponse/,
  )
  assert.match(nativeClient, /BookingCreatePayload\([\s\S]*classSessionId: classSessionId,[\s\S]*useCredit: useCredit,[\s\S]*futureMembershipPlanId: futureMembershipPlanId/)

  const nativeBookingsStore = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift")
  assert.match(nativeBookingsStore, /pendingPaymentSheet/)
  assert.match(nativeBookingsStore, /confirmPaymentSheet/)
  assert.match(nativeBookingsStore, /actionLabel: useCredit \? "Use Credits"/)
  assert.match(nativeBookingsStore, /\$0\.classType\.price > 0/)
  assert.match(nativeBookingsStore, /hasCurrentCredit \|\| hasExactFutureMembershipCredit/)
  assert.match(nativeBookingsStore, /futureMembershipPlanId: useCredit \? \$0\.futureMembershipPlanId : nil/)
  assert.match(nativeBookingsStore, /useCredit: useCredit,[\s\S]*futureMembershipPlanId: useCredit \? futureMembershipPlanId : nil/)
  assert.match(nativeBookingsStore, /paymentAttemptId: paymentAttemptID/)
  assert.match(nativeBookingsStore, /requireProviderCheckout: requireProviderCheckout/)
  assert.match(nativeBookingsStore, /clientCreditSummary\(upcoming\.creditSnapshot \?\? available\.creditSnapshot\)/)
  assert.match(nativeBookingsStore, /bookingOptions: \$0\.bookingOptions \?\? \[\]/)

  const nativeBookingModels = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeScheduleModels.swift")
  assert.match(nativeBookingModels, /bookingActionDescription: String\?/)
  assert.match(nativeBookingModels, /availableCredits: Int\?/)
  assert.match(nativeBookingModels, /useCredit: Bool/)
  assert.match(nativeBookingModels, /futureMembershipPlanId: String\?/)
  assert.match(nativeBookingModels, /requireProviderCheckout: Bool/)

  const nativeBookingsScreen = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
  assert.match(nativeBookingsScreen, /StripePaymentSheet/)
  assert.match(nativeBookingsScreen, /PaymentSheet\([\s\S]*paymentIntentClientSecret/)
  assert.match(nativeBookingsScreen, /\.sheet\(item: \$paymentSheetPayload/)
  assert.match(nativeBookingsScreen, /useCredit: card\.useCredit/)
  assert.match(nativeBookingsScreen, /futureMembershipPlanId: card\.futureMembershipPlanId/)
  assert.match(nativeBookingsScreen, /requireProviderCheckout: card\.requireProviderCheckout/)
  assert.match(nativeBookingsScreen, /NativeBookingOptionsSheet/)
  assert.match(nativeBookingsScreen, /Save this card for faster booking/)

  const nativeRootScreens = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeRootScreens.swift")
  assert.match(nativeRootScreens, /card\.bookingActionDescription/)

  console.log("Mobile schedule credit booking logic passed")
}

run()
