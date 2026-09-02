import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  addMembershipInterval,
  createMembershipArrangementToken,
  hashMembershipArrangementSettlementPlan,
  membershipPlanMatchesArrangementOffer,
  hashMembershipArrangementToken,
  membershipStartDate,
  parseMembershipArrangementSettlementPlan,
  resolveMembershipArrangementPeriod,
} from "../../src/lib/payments/membership-arrangement"
import { classifySucceededProviderCheckoutSettlement } from "../../src/lib/payments/provider-checkout-fulfillment"
import {
  membershipArrangementCheckoutAccess,
  membershipArrangementHistoricAmountForAction,
  membershipArrangementStatusAfterCheckoutAbandonment,
} from "../../src/lib/payments/membership-arrangement-checkout-access"

const base = {
  version: 1,
  kind: "membership_arrangement",
  arrangementId: "arrangement_1",
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  locationName: "Enniskillen",
  classTypeId: "class_type_1",
  classTypeName: "Reformer Pilates",
  action: "COLLECT_HISTORIC_AND_RESTART",
  creditMode: "GRANT_ON_PAYMENT",
  offerId: "weekly_membership",
  offerLabel: "Weekly membership",
  offerDescription: "One class credit each week",
  currency: "gbp",
  membershipAmountMinor: 2700,
  historicAmountMinor: 1500,
  totalAmountMinor: 4200,
  historicReason: "Membership period 15 July–21 July",
  creditsPerInterval: 1,
  billingInterval: "week",
  billingIntervalCount: 1,
  startsAt: "2026-08-13T12:00:00.000Z",
  intervalEndsAt: "2026-08-20T12:00:00.000Z",
  nextChargeAt: "2026-08-20T12:00:00.000Z",
  existingPlanId: "old_plan_1",
  existingPlanUpdatedAt: "2026-08-13T09:00:00.000Z",
  preparedAt: "2026-08-13T10:00:00.000Z",
  expiresAt: "2026-08-20T10:00:00.000Z",
} as const

assert.equal(
  membershipArrangementCheckoutAccess({
    arrangementStatus: "OPENED",
    paymentStatus: null,
    paymentOperationStatus: null,
  }),
  "START"
)

assert.equal(
  membershipArrangementHistoricAmountForAction({
    action: "RESTART_MEMBERSHIP",
    enteredAmountMinor: 1_234,
  }),
  0,
  "a hidden older-balance field must never change a plain restart charge"
)
assert.equal(
  membershipArrangementHistoricAmountForAction({
    action: "COLLECT_HISTORIC_AND_RESTART",
    enteredAmountMinor: 1_234,
  }),
  1_234
)
assert.equal(
  membershipArrangementStatusAfterCheckoutAbandonment({
    operationStatus: "CANCELED",
    lastErrorCode: "CLIENT_ABANDONED_CHECKOUT",
    paymentId: "payment_1",
  }),
  "CANCELLED"
)
assert.equal(
  membershipArrangementStatusAfterCheckoutAbandonment({
    operationStatus: "CANCELED",
    lastErrorCode: "CHECKOUT_EXPIRED",
    paymentId: "payment_1",
  }),
  "EXPIRED"
)
for (const operationStatus of ["FAILED", "PROCESSING", "OUTCOME_UNKNOWN"]) {
  assert.equal(
    membershipArrangementStatusAfterCheckoutAbandonment({
      operationStatus,
      lastErrorCode: "CLIENT_ABANDONED_CHECKOUT",
      paymentId: "payment_1",
    }),
    null,
    `${operationStatus} must never make an arrangement safely repayable`
  )
}
assert.equal(
  membershipArrangementCheckoutAccess({
    arrangementStatus: "PROCESSING",
    paymentStatus: "PROCESSING",
    paymentOperationStatus: "REQUIRES_ACTION",
  }),
  "RESUME_CUSTOMER_ACTION"
)
for (const operationStatus of ["IN_PROGRESS", "OUTCOME_UNKNOWN", "SUCCEEDED", null]) {
  assert.equal(
    membershipArrangementCheckoutAccess({
      arrangementStatus: "PROCESSING",
      paymentStatus: "PROCESSING",
      paymentOperationStatus: operationStatus,
    }),
    "WAIT_FOR_REVIEW",
    `${operationStatus || "missing"} must never allow an in-flight payment replay`
  )
}
assert.equal(
  membershipArrangementCheckoutAccess({
    arrangementStatus: "PROCESSING",
    paymentStatus: "SUCCEEDED",
    paymentOperationStatus: "REQUIRES_ACTION",
  }),
  "WAIT_FOR_REVIEW",
  "a succeeded payment must never display another customer payment action"
)

const plan = parseMembershipArrangementSettlementPlan(base)
assert.equal(plan.totalAmountMinor, 4200)
assert.equal(plan.locationId, "location_1")
assert.equal(plan.creditMode, "GRANT_ON_PAYMENT")
assert.equal(hashMembershipArrangementSettlementPlan(plan).length, 64)

const eightClassOffer = {
  offerId: "membership-8",
  locationId: "enniskillen",
  currency: "gbp",
  amountMinor: 11000,
  creditsPerInterval: 8,
  billingInterval: "month" as const,
  billingIntervalCount: 1,
}
const liveEightClassPlan = {
  id: "plan_8",
  locationId: "enniskillen",
  metadata: { offerId: "membership-8" },
  pricePerCycle: 110,
  currency: "gbp",
  creditsPerInterval: 8,
  billingInterval: "month",
  billingIntervalCount: 1,
}
assert.equal(
  membershipPlanMatchesArrangementOffer(liveEightClassPlan, eightClassOffer),
  true,
  "the same stored offer must be treated as a duplicate"
)
assert.equal(
  membershipPlanMatchesArrangementOffer(liveEightClassPlan, {
    ...eightClassOffer,
    offerId: "membership-4",
    amountMinor: 5500,
    creditsPerInterval: 4,
  }),
  false,
  "a distinct four-class membership must be allowed alongside an eight-class membership"
)
assert.equal(
  membershipPlanMatchesArrangementOffer(
    { ...liveEightClassPlan, metadata: null, locationId: null },
    eightClassOffer
  ),
  true,
  "a legacy plan without offer metadata must still block an identical renewal"
)
assert.equal(
  membershipPlanMatchesArrangementOffer(
    { ...liveEightClassPlan, metadata: null, creditsPerInterval: 4, pricePerCycle: 55 },
    eightClassOffer
  ),
  false,
  "legacy plans with different renewal economics must not block a distinct membership"
)
assert.equal(
  membershipPlanMatchesArrangementOffer(
    { ...liveEightClassPlan, locationId: "donegal" },
    eightClassOffer
  ),
  false,
  "the same offer at a different location must not block location-specific memberships"
)

const changedAmount = parseMembershipArrangementSettlementPlan({
  ...base,
  membershipAmountMinor: 2800,
  totalAmountMinor: 4300,
})
assert.notEqual(
  hashMembershipArrangementSettlementPlan(changedAmount),
  hashMembershipArrangementSettlementPlan(plan),
  "changing the exact charge must change the immutable settlement identity"
)
const changedLocation = parseMembershipArrangementSettlementPlan({
  ...base,
  locationId: "location_2",
})
assert.notEqual(
  hashMembershipArrangementSettlementPlan(changedLocation),
  hashMembershipArrangementSettlementPlan(plan),
  "changing the routed location must change the immutable settlement identity"
)

assert.throws(
  () => parseMembershipArrangementSettlementPlan({ ...base, unexpected: true }),
  /unknown or missing fields/
)
assert.throws(
  () => parseMembershipArrangementSettlementPlan({ ...base, totalAmountMinor: 4199 }),
  /amount breakdown/
)
assert.throws(
  () => parseMembershipArrangementSettlementPlan({
    ...base,
    action: "COLLECT_HISTORIC_ONLY",
  }),
  /Historic-only arrangement amounts/
)
assert.throws(
  () => parseMembershipArrangementSettlementPlan({
    ...base,
    intervalEndsAt: "2026-08-21T12:00:00.000Z",
  }),
  /period is invalid/
)

assert.equal(
  addMembershipInterval(new Date("2026-01-31T12:00:00.000Z"), "month", 1).toISOString(),
  "2026-02-28T12:00:00.000Z",
  "monthly billing must clamp cleanly at month end"
)
assert.equal(
  addMembershipInterval(new Date("2026-08-13T12:00:00.000Z"), "week", 2).toISOString(),
  "2026-08-27T12:00:00.000Z"
)
assert.equal(membershipStartDate("2026-08-13").toISOString(), "2026-08-13T12:00:00.000Z")
assert.throws(() => membershipStartDate("13/08/2026"), /invalid/)

const backdatedFourWeekPeriod = resolveMembershipArrangementPeriod({
  startsOn: "2026-08-07",
  preparedAt: new Date("2026-08-14T09:00:00.000Z"),
  billingInterval: "week",
  billingIntervalCount: 4,
})
assert.equal(backdatedFourWeekPeriod.isBackdated, true)
assert.equal(backdatedFourWeekPeriod.startsAt.toISOString(), "2026-08-07T12:00:00.000Z")
assert.equal(backdatedFourWeekPeriod.intervalEndsAt.toISOString(), "2026-09-04T12:00:00.000Z")
assert.equal(backdatedFourWeekPeriod.nextChargeAt.toISOString(), "2026-09-04T12:00:00.000Z")
assert.equal(
  backdatedFourWeekPeriod.expiresAt.toISOString(),
  "2026-08-21T09:00:00.000Z",
  "a safely backdated four-week period should retain the normal seven-day link window"
)

const sameDayPeriod = resolveMembershipArrangementPeriod({
  startsOn: "2026-08-14",
  preparedAt: new Date("2026-08-14T09:00:00.000Z"),
  billingInterval: "week",
  billingIntervalCount: 4,
})
assert.equal(
  sameDayPeriod.startsAt.toISOString(),
  "2026-08-14T09:00:00.000Z",
  "a period starting today must be active immediately after payment"
)

const shortenedBackdatedLink = resolveMembershipArrangementPeriod({
  startsOn: "2026-08-02",
  preparedAt: new Date("2026-08-14T10:00:00.000Z"),
  billingInterval: "week",
  billingIntervalCount: 2,
})
assert.equal(shortenedBackdatedLink.nextChargeAt.toISOString(), "2026-08-16T12:00:00.000Z")
assert.equal(
  shortenedBackdatedLink.expiresAt.toISOString(),
  "2026-08-15T12:00:00.000Z",
  "a backdated link must close 24 hours before its next renewal"
)

assert.throws(
  () => resolveMembershipArrangementPeriod({
    startsOn: "2026-08-07",
    preparedAt: new Date("2026-08-14T09:00:00.000Z"),
    billingInterval: "week",
    billingIntervalCount: 1,
  }),
  /ends too soon/,
  "an already-ended period must be collected as a historic amount, not activated as an overdue recurring plan"
)
assert.throws(
  () => resolveMembershipArrangementPeriod({
    startsOn: "2026-09-15",
    preparedAt: new Date("2026-08-14T09:00:00.000Z"),
    billingInterval: "week",
    billingIntervalCount: 4,
  }),
  /next 31 days/
)
assert.throws(
  () => resolveMembershipArrangementPeriod({
    startsOn: "2025-08-12",
    preparedAt: new Date("2026-08-14T09:00:00.000Z"),
    billingInterval: "month",
    billingIntervalCount: 24,
  }),
  /previous 366 days/
)

const token = createMembershipArrangementToken()
assert.match(token.token, /^[A-Za-z0-9_-]{32,100}$/)
assert.equal(token.hash, hashMembershipArrangementToken(token.token))
assert.equal(token.lastFour, token.token.slice(-4))
assert.equal(token.hash.length, 64)
assert.notEqual(token.token, token.hash, "the raw public token must never be stored as its database lookup")

const checkoutMetadata = {
  version: 1,
  purpose: "MEMBERSHIP_ARRANGEMENT",
  clientReturnUrl: "https://www.thecurrent.app/membership/arrangement/token",
  clientCancelUrl: null,
  locationId: "location_1",
}
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CREATE_PAYMENT",
    status: "SUCCEEDED",
    requestMetadata: checkoutMetadata,
  }),
  "MEMBERSHIP_ARRANGEMENT"
)
assert.equal(
  classifySucceededProviderCheckoutSettlement({
    type: "CHARGE_SAVED_METHOD",
    status: "SUCCEEDED",
    requestMetadata: checkoutMetadata,
  }),
  "UNCLASSIFIED",
  "a recovery link must never silently become an off-session charge"
)

const finalizer = readFileSync(
  join(process.cwd(), "src/lib/payments/membership-arrangement-finalization.ts"),
  "utf8"
)
assert.match(finalizer, /MEMBERSHIP_ARRANGEMENT_IDENTITY_MISMATCH/)
assert.match(finalizer, /MEMBERSHIP_ARRANGEMENT_COMPETING_LIVE_PLAN/)
assert.match(finalizer, /plan\.creditMode === "GRANT_ON_PAYMENT"/)
assert.match(finalizer, /status: "MANUAL_REVIEW"/)
assert.match(finalizer, /markProviderInitialRecurringSetupRequired/)
assert.match(
  finalizer,
  /MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS[\s\S]*selected next payment date is now too close/,
  "a slow or abandoned provider checkout must not activate a now-imminent renewal"
)
assert.match(
  finalizer,
  /providerBookingRenewalIdentity:[\s\S]{0,500}activationState: "PENDING_AUTHORITY"/,
  "a paid arrangement must remain pending while the separate recurring-card setup bridge is prepared"
)
assert.doesNotMatch(
  finalizer,
  /activationState:\s*recurringAuthority/,
  "missing recurring authority must not pre-emptively invalidate the safe setup bridge"
)

const refundService = readFileSync(
  join(process.cwd(), "src/lib/payment-refund-service.ts"),
  "utf8"
)
assert.match(refundService, /payment\.membershipArrangement\?\.resultPlanId/)
assert.match(refundService, /providerAgreementRefundEffectiveUntil/)
assert.match(refundService, /status: "CANCELED"/)
assert.match(refundService, /status: "cancelled"/)

const ownerPanel = readFileSync(
  join(process.cwd(), "src/components/clients/client-membership-arrangement-panel.tsx"),
  "utf8"
)
assert.match(ownerPanel, /Choose an existing membership/)
assert.doesNotMatch(
  ownerPanel,
  /Custom membership price/i,
  "the owner must select the existing studio catalogue rather than inventing an offer"
)
assert.match(
  ownerPanel,
  /setData\(body\)[\s\S]{0,180}setCreatedLink\(""\)/,
  "refreshing server state must clear a link that may have been cancelled in another browser"
)
assert.match(
  ownerPanel,
  /await load\(\)[\s\S]{0,100}setCreatedLink\(body\.publicUrl\)/,
  "a newly created link must only be displayed after its authoritative list has refreshed"
)
assert.match(ownerPanel, /Membership period started \/ starts/)
assert.match(ownerPanel, /Backdated-period check:/)
assert.match(ownerPanel, /Payment today will not move the next payment date/)
assert.match(ownerPanel, /backdatedPeriodConfirmed/)

const ownerRoute = readFileSync(
  join(process.cwd(), "src/app/api/studio/clients/[clientId]/membership-arrangements/route.ts"),
  "utf8"
)
assert.match(ownerRoute, /backdatedPeriodConfirmed: body\?\.backdatedPeriodConfirmed === true/)

const arrangementService = readFileSync(
  join(process.cwd(), "src/lib/payments/membership-arrangement.ts"),
  "utf8"
)
assert.match(
  arrangementService,
  /period\.isBackdated[\s\S]{0,100}input\.backdatedPeriodConfirmed !== true/,
  "the server must independently require confirmation for a backdated period"
)
assert.match(arrangementService, /recoveryPeriod:/)

const customerPage = readFileSync(
  join(process.cwd(), "src/app/membership/arrangement/[token]/membership-arrangement-client.tsx"),
  "utf8"
)
assert.match(customerPage, /Future payments are included/)
assert.match(customerPage, /By continuing, you confirm:/)
assert.match(
  customerPage,
  /recurringConsent:[\s\S]*accepted: true,[\s\S]*PROVIDER_RECURRING_CONSENT_VERSION/
)
assert.doesNotMatch(customerPage, /setAccepted/)
assert.doesNotMatch(customerPage, /saveForNextTime/)
assert.match(customerPage, /savePaymentMethod: true/)
assert.match(customerPage, /Card saved for faster checkout/)
assert.match(customerPage, /This payment covers the membership period that began on/)
assert.match(customerPage, /Paying today does not move the next payment date/)
assert.match(customerPage, /PROVIDER_CUSTOMER_SAVED_METHOD_CONSENT_TEXT/)
assert.match(customerPage, /Please do not pay again/)
assert.match(customerPage, /This does not make another charge/)
assert.match(customerPage, /paymentStatus === "REFUNDED"/)
assert.match(customerPage, /This membership link is closed/)
assert.match(
  customerPage,
  /if \(!checkout && !methodSetup\) return[\s\S]{0,2500}currentAccess !== "RESUME_CUSTOMER_ACTION"[\s\S]{0,500}setCheckout\(null\)/,
  "a slow provider callback must be recoverable through read-only arrangement polling"
)
assert.match(
  customerPage,
  /methodSetup && !current\.paymentMethodSetupRequired[\s\S]{0,150}setMethodSetup\(null\)/,
  "a completed recurring-card setup must leave the disabled secure form without a manual refresh"
)

const providerCheckoutCompletionRoute = readFileSync(
  join(
    process.cwd(),
    "src/app/api/payments/checkouts/[checkoutId]/complete/route.ts"
  ),
  "utf8"
)
assert.match(
  providerCheckoutCompletionRoute,
  /claims\.purpose === "MEMBERSHIP_ARRANGEMENT"[\s\S]{0,200}finalizeMembershipArrangementCheckout\(checkoutId\)/,
  "a completed membership arrangement must return to the friendly customer success page"
)

const sql = readFileSync(
  join(process.cwd(), "prisma/sql/add_membership_arrangements.sql"),
  "utf8"
)
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL ON TABLE "MembershipArrangement" FROM anon, authenticated/)
assert.match(sql, /"totalAmountMinor" = "membershipAmountMinor" \+ "historicAmountMinor"/)
assert.match(sql, /MembershipArrangement_action_amounts_check/)
assert.match(sql, /MembershipArrangement_one_open_client_key/)
assert.doesNotMatch(sql, /INSERT INTO|UPDATE "(?:Client|Payment|ClientBookingPlan)"|DELETE FROM/)

console.log("membership arrangement safety logic passed")
