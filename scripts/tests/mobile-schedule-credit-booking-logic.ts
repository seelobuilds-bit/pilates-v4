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
  assert.match(scheduleRoute, /creditByLocation/)
  assert.match(scheduleRoute, /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"\] \}/)

  const scheduleBookRoute = read("src/app/api/mobile/schedule/book/route.ts")
  assert.match(scheduleBookRoute, /tryBookPaidClassWithSavedCard/)
  assert.match(scheduleBookRoute, /requireCustomerCardOnFilePaymentMethod/)
  assert.match(scheduleBookRoute, /collectionMethod: "CARD_ON_FILE"/)
  assert.match(scheduleBookRoute, /createMobilePaymentSheet/)
  assert.match(scheduleBookRoute, /requiresPaymentSheet: true/)
  assert.match(scheduleBookRoute, /resolveStripePaymentRoute\(studio, \{[\s\S]*locationId: classSession\.locationId/)
  assert.doesNotMatch(scheduleBookRoute, /Paid classes must be booked on web checkout for now/)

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

  const scheduleListScreen = read("mobile/app/(app)/schedule.tsx")
  assert.match(scheduleListScreen, /item\.bookingActionDescription/)
  assert.match(scheduleListScreen, /item\.canBook \?/)
  assert.match(scheduleListScreen, /item\.canCheckoutOnWeb \?/)
  assert.doesNotMatch(scheduleListScreen, /isPaidClass \? \(/)

  const scheduleDetailScreen = read("mobile/app/(app)/schedule/[sessionId].tsx")
  assert.match(scheduleDetailScreen, /data\.canCheckoutOnWeb && !data\.canBook/)
  assert.match(scheduleDetailScreen, /Credits available/)
  assert.match(scheduleDetailScreen, /data\.bookingActionLabel/)

  const mobileTypes = read("mobile/src/types/mobile.ts")
  assert.match(mobileTypes, /availableCredits\?: number/)
  assert.match(mobileTypes, /bookingActionLabel\?: string \| null/)
  assert.match(mobileTypes, /bookingActionDescription\?: string \| null/)

  const nativeClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
  assert.match(nativeClient, /requiresPaymentSheet: Bool\?/)
  assert.match(nativeClient, /MobileBookingPaymentSheet/)
  assert.match(nativeClient, /confirmPaymentSheetBooking/)
  assert.match(nativeClient, /bookingActionLabel: String\?/)
  assert.match(nativeClient, /bookingActionDescription: String\?/)
  assert.match(nativeClient, /updateBookingAttendance/)

  const nativeBookingsStore = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift")
  assert.match(nativeBookingsStore, /pendingPaymentSheet/)
  assert.match(nativeBookingsStore, /confirmPaymentSheet/)
  assert.match(nativeBookingsStore, /bookingActionLabel \?\? "Book"/)
  assert.match(nativeBookingsStore, /bookingActionDescription/)

  const nativeBookingsScreen = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
  assert.match(nativeBookingsScreen, /StripePaymentSheet/)
  assert.match(nativeBookingsScreen, /PaymentSheet\([\s\S]*paymentIntentClientSecret/)
  assert.match(nativeBookingsScreen, /\.sheet\(item: \$paymentSheetPayload/)
  assert.match(nativeBookingsScreen, /ClientBookingsGuidedFlowScreen/)
  assert.match(nativeBookingsScreen, /NativeClientBookingStep/)
  assert.match(nativeBookingsScreen, /Select location/)
  assert.match(nativeBookingsScreen, /Select package/)
  assert.match(nativeBookingsScreen, /NativeAttendanceButton/)
  assert.match(nativeBookingsScreen, /Check in/)
  assert.match(nativeBookingsScreen, /No show/)

  const mobileAttendanceRoute = read("src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/route.ts")
  assert.match(mobileAttendanceRoute, /decoded\.role !== "OWNER" && decoded\.role !== "TEACHER"/)
  assert.match(mobileAttendanceRoute, /ATTENDANCE_STATUSES/)
  assert.match(mobileAttendanceRoute, /classSession: \{ teacherId: decoded\.teacherId \}/)
  assert.match(mobileAttendanceRoute, /data: \{ status \}/)

  console.log("Mobile schedule credit booking logic passed")
}

run()
