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
  assert.match(scheduleRoute, /canBook && isPaidClass[\s\S]*\? "Book with 1 credit"/)
  assert.match(scheduleRoute, /Book class/)
  assert.match(scheduleRoute, /Book free/)
  assert.match(scheduleRoute, /credits at this location/)
  assert.match(scheduleRoute, /getClientCreditSummary/)
  assert.match(scheduleRoute, /createClientCreditSnapshot/)
  assert.match(scheduleRoute, /creditSnapshot:/)
  assert.match(scheduleRoute, /mobileBookingOptions/)
  assert.match(scheduleRoute, /applyClientBookingEligibility/)
  assert.match(scheduleRoute, /bookingCatalog/)
  assert.match(scheduleRoute, /bookingOption: option,[\s\S]*classType: \{/)
  assert.match(scheduleRoute, /session\.classType\.id\.localeCompare\(existing\.classType\.id\)/)
  assert.match(scheduleRoute, /requiresProviderCheckout: providerCheckoutLocations\.has/)
  assert.match(scheduleRoute, /catalogSessions/)
  assert.match(scheduleRoute, /if \(mode === "catalog"\)/)
  assert.match(scheduleRoute, /parseStudioBookingFlowConfig\(/)
  assert.match(
    scheduleRoute,
    /if \(!bookingFlowConfig\.normal\.buyCreditsOnlyEnabled\) \{[\s\S]*bookingCatalog: \[\]/,
  )
  assert.match(scheduleRoute, /distinct: \["classTypeId", "locationId"\]/)
  assert.match(scheduleRoute, /createHash\("sha256"\)/)
  assert.match(scheduleRoute, /bookingType === "intro"/)
  assert.match(scheduleRoute, /creditByLocation/)
  assert.match(scheduleRoute, /status: \{ in: \["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"\] \}/)
  assert.match(
    scheduleRoute,
    /futureMembershipPlanId:[\s\S]*futureMembershipCredit\?\.planId \|\| null/,
  )
  assert.match(
    scheduleRoute,
    /shouldUseFutureMembershipCredit\s*=\s*params\.clientCredits <= 0 && params\.futureMembershipCreditAvailable/,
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
    /futureMembershipPlanId && availableCredits > 0[\s\S]*MOBILE_CURRENT_CREDIT_FIRST_ERROR/,
  )
  assert.match(
    scheduleBookRoute,
    /const currentCredits = await getClientCreditBalance[\s\S]*futureMembershipPlanId && currentCredits > 0[\s\S]*MOBILE_CURRENT_CREDIT_FIRST_ERROR[\s\S]*futureMembershipPlanId && currentCredits <= 0[\s\S]*resolveFutureMembershipBookingReservation/,
  )
  // A failed credit spend throws (rolling the booking back): the one-class-a-day pass reason
  // first, otherwise the plain no-credit message.
  assert.match(
    scheduleBookRoute,
    /if \(!creditUpdate\.ok\) \{[^}]*if \(creditUpdate\.oneClassADay\) throw new OneClassADayError\(creditUpdate\.oneClassADay\)\s*throw new Error\(MOBILE_CREDIT_UNAVAILABLE_ERROR\)/,
  )
  assert.match(scheduleBookRoute, /enforceOneClassADay: true/)
  assert.match(
    scheduleBookRoute,
    /error instanceof OneClassADayError\) \{\s*return NextResponse\.json\(\{ error: error\.message, code: error\.code \}, \{ status: 400 \}\)/,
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
  assert.match(scheduleDetailRoute, /canBook && isPaidClass[\s\S]*\? "Book with 1 credit"/)
  assert.match(scheduleDetailRoute, /Book class/)
  assert.match(scheduleDetailRoute, /Book free/)
  assert.match(scheduleDetailRoute, /credits at this location/)
  assert.match(scheduleDetailRoute, /getClientCreditBalance/)
  assert.match(
    scheduleDetailRoute,
    /futureMembershipPlanId:[\s\S]*futureMembershipCredit\?\.planId \|\| null/,
  )
  assert.match(
    scheduleDetailRoute,
    /shouldUseFutureMembershipCredit\s*=\s*params\.clientCredits <= 0 && params\.futureMembershipCreditAvailable/,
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
  assert.match(mobileApi, /futureMembershipPlanId: options\.useCredit \? options\.futureMembershipPlanId \|\| null : null/)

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
  assert.match(nativeClient, /bookingCatalog: \[MobileBookingCatalogEntry\]\?/)
  assert.match(nativeClient, /func purchaseCredits\(/)
  assert.match(nativeClient, /create-credit-purchase-intent/)
  assert.match(nativeClient, /func confirmCreditPurchase\(/)
  assert.match(nativeClient, /confirm-credit-purchase/)
  assert.match(
    nativeClient,
    /func bookClass\([\s\S]*classSessionId: String,[\s\S]*useCredit: Bool,[\s\S]*futureMembershipPlanId: String\?,[\s\S]*paymentAttemptId: String,[\s\S]*requireProviderCheckout: Bool[\s\S]*?\) async throws -> MobileBookingMutationResponse/,
  )
  assert.match(nativeClient, /BookingCreatePayload\([\s\S]*classSessionId: classSessionId,[\s\S]*useCredit: useCredit,[\s\S]*futureMembershipPlanId: futureMembershipPlanId/)

  const nativeBookingsStore = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift")
  assert.match(nativeBookingsStore, /pendingPaymentSheet/)
  assert.match(nativeBookingsStore, /confirmPaymentSheet/)
  assert.match(nativeBookingsStore, /useCredit\s*\?\s*"Book with 1 credit"/)
  assert.match(nativeBookingsStore, /\$0\.classType\.price > 0/)
  assert.match(nativeBookingsStore, /hasCurrentCredit \|\| hasExactFutureMembershipCredit/)
  assert.match(nativeBookingsStore, /let canPerformBookingAction =/)
  assert.match(nativeBookingsStore, /canPerformBookingAction \? "Book" : "Booking closed"/)
  assert.match(nativeBookingsStore, /canPerformBookingAction \? \.book : nil/)
  assert.match(nativeBookingsStore, /futureMembershipPlanId: useCredit \? \$0\.futureMembershipPlanId : nil/)
  assert.match(nativeBookingsStore, /useCredit: useCredit,[\s\S]*futureMembershipPlanId: useCredit \? futureMembershipPlanId : nil/)
  assert.match(nativeBookingsStore, /paymentAttemptId: paymentAttemptID/)
  assert.match(nativeBookingsStore, /requireProviderCheckout: requireProviderCheckout/)
  assert.match(nativeBookingsStore, /clientBookingCreditSummary\(creditSnapshot\)/)
  assert.match(nativeBookingsStore, /bookingOptions: \$0\.bookingOptions \?\? \[\]/)
  assert.match(nativeBookingsStore, /availableOffers:/)
  assert.match(nativeBookingsStore, /catalog\?\.bookingCatalog \?\? available\.bookingCatalog/)
  assert.match(nativeBookingsStore, /public func purchaseCredits\(/)
  assert.match(nativeBookingsStore, /credit-purchase:\\?\(offer\.id\)/)
  assert.match(nativeBookingsStore, /confirmCreditPaymentSheet/)
  assert.match(nativeBookingsStore, /confirmCreditProviderCheckout/)
  assert.match(nativeBookingsStore, /nativeStripePaymentSheetForCreditPurchase/)
  assert.match(
    nativeBookingsStore,
    /let recurringPaymentRequested =[\s\S]*bookingOption\?\.recurring == true \|\| autoRenew/,
  )
  assert.match(
    nativeBookingsStore,
    /let recurringPaymentRequested = offer\.option\.recurring \|\| autoRenew/,
  )

  const nativeBookingModels = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeScheduleModels.swift")
  assert.match(nativeBookingModels, /bookingActionDescription: String\?/)
  assert.match(nativeBookingModels, /availableCredits: Int\?/)
  assert.match(nativeBookingModels, /useCredit: Bool/)
  assert.match(nativeBookingModels, /futureMembershipPlanId: String\?/)
  assert.match(nativeBookingModels, /requireProviderCheckout: Bool/)
  assert.match(nativeBookingModels, /locationId: String\?/)
  assert.match(nativeBookingModels, /struct NativeBookingOffer/)

  const nativeProviderCheckout = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/MobileProviderCheckout.swift")
  assert.match(nativeProviderCheckout, /nativeStripePaymentSheetForBooking/)
  assert.match(nativeProviderCheckout, /nativeStripePaymentSheetForCreditPurchase/)
  assert.match(nativeProviderCheckout, /allowedPurpose: "CREDIT_PURCHASE"/)

  const nativeBookingsScreen = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
  assert.match(nativeBookingsScreen, /StripePaymentSheet/)
  assert.match(nativeBookingsScreen, /PaymentSheet\([\s\S]*paymentIntentClientSecret/)
  assert.match(nativeBookingsScreen, /\.fullScreenCover\(item: \$paymentSheetPayload/)
  assert.match(nativeBookingsScreen, /useCredit: canUseCredits\(card, quantity: selectedSeatQuantity\)/)
  assert.match(nativeBookingsScreen, /futureMembershipPlanId: card\.futureMembershipPlanId/)
  assert.match(nativeBookingsScreen, /requireProviderCheckout: card\.requireProviderCheckout/)
  assert.match(nativeBookingsScreen, /NativeBookingOptionsSheet/)
  assert.match(nativeBookingsScreen, /NativeCreditPurchaseSheet/)
  assert.match(nativeBookingsScreen, /No class is booked now/)
  assert.match(nativeBookingsScreen, /Future payments are included/)
  assert.match(nativeBookingsScreen, /By continuing, you confirm:/)
  assert.doesNotMatch(nativeBookingsScreen, /I accept recurring payment authorisation/)
  assert.doesNotMatch(nativeBookingsScreen, /Choose the first class you want to book/)
  assert.match(nativeBookingsScreen, /Card saved for faster checkout/)
  assert.doesNotMatch(nativeBookingsScreen, /Toggle\("Save this card/)
  assert.match(
    nativeBookingsStore,
    /let customerSavedMethodRequested =[\s\S]*customerSavedMethodAvailable == true \|\| savePaymentMethod/,
  )

  const nativeRootScreens = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeRootScreens.swift")
  assert.match(nativeRootScreens, /card\.bookingActionDescription/)
  assert.match(nativeRootScreens, /ClientBookingView/)
  assert.match(nativeRootScreens, /case flow/)
  assert.match(nativeRootScreens, /case schedule/)
  assert.match(nativeRootScreens, /Choose a location/)
  assert.match(nativeRootScreens, /Get class credits/)
  assert.match(nativeRootScreens, /selectedLocationID/)
  assert.match(
    nativeRootScreens,
    // Since #340 the rule lives in a static helper that also hides offers when the studio switched
    // credit purchases off; no location still means no offers. Since 13 Nov 2026 "Get class credits"
    // sits on the Bookings home: it lists the locations that sell credits (hidden when buying credits
    // is off) and opens that location's offers through the same helper.
    /static func visibleOffers\(in snapshot: ClientBookingsSnapshot, locationID: String\?\)[\s\S]*, let locationID else \{ return \[\] \}[\s\S]*static func creditLocations\(in snapshot: ClientBookingsSnapshot\)[\s\S]*buyCreditsOnlyEnabled != false[\s\S]*Self\.visibleOffers\(in: snapshot, locationID: locationID\)/,
  )
  assert.match(nativeRootScreens, /offer\.option\.recurring \? "Start membership" : "Buy credits"/)

  const creditAuth = read("src/lib/credit-purchase-client-auth.ts")
  assert.match(creditAuth, /decoded\.actorType !== "CLIENT"/)
  assert.match(creditAuth, /decoded\.role !== "CLIENT"/)
  assert.match(creditAuth, /decoded\.studioId !== expected\.studioId/)
  assert.match(creditAuth, /decoded\.studioSubdomain !== expected\.studioSubdomain/)

  for (const routePath of [
    "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
    "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
  ]) {
    assert.match(read(routePath), /resolveCreditPurchaseClientIdentity/)
  }

  const mobileRegisterRoute = read("src/app/api/mobile/auth/register/route.ts")
  assert.match(mobileRegisterRoute, /marketingEmailOptIn/)
  assert.match(mobileRegisterRoute, /marketingSmsOptIn/)
  assert.match(mobileRegisterRoute, /bcrypt\.hash\(password, 10\)/)
  assert.match(mobileRegisterRoute, /signMobileToken/)
  assert.match(mobileRegisterRoute, /buildPublicRateLimitKey\("mobile-registration:ip"/)
  assert.match(mobileRegisterRoute, /buildHashedPublicRateLimitKey/)
  assert.match(mobileRegisterRoute, /status: 201/)

  const nativeBootstrapClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeBootstrapClient.swift")
  assert.match(nativeBootstrapClient, /NativeRegistrationRequest/)
  assert.match(nativeBootstrapClient, /\/api\/mobile\/auth\/register/)

  const nativeAppStores = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeAppStores.swift")
  assert.match(nativeAppStores, /Create your account/)
  assert.match(nativeAppStores, /Join and book without leaving the app/)
  assert.match(nativeAppStores, /marketingEmailOptIn: marketingEmailOptIn/)
  assert.match(nativeAppStores, /marketingSmsOptIn: marketingSmsOptIn/)
  assert.match(nativeAppStores, /sessionStore\.startSession\(user: response\.user, token: response\.token\)/)

  console.log("Mobile schedule credit booking logic passed")
}

run()
