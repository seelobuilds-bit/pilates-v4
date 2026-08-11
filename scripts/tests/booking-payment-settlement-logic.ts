import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// This repository uses the Next.js "@/" alias, while this focused test runs
// directly under ts-node. Resolve that alias before loading the production
// helper so the behavioral checks exercise the real parser and hash code.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (
    request: string,
    parent: unknown,
    isMain: boolean,
    options?: unknown
  ) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(
  request: string,
  parent: unknown,
  isMain: boolean,
  options?: unknown
) {
  const resolvedRequest = request.startsWith("@/")
    ? join(root, "src", request.slice(2))
    : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}
const {
  buildBookingSettlementPlan,
  hasSufficientPlannedExistingCredits,
  hashBookingSettlementPlan,
  parseBookingSettlementPlan,
// eslint-disable-next-line @typescript-eslint/no-require-imports
} = require("../../src/lib/booking-payment-settlement") as typeof import("../../src/lib/booking-payment-settlement")

const plan = buildBookingSettlementPlan({
  studioId: "studio_reformed",
  clientId: "client_roisin",
  locationId: "location_donegal",
  currency: "EUR",
  paymentAmountMinor: 6300,
  bookingType: "single",
  seats: [1, 2, 3].map((seatNumber) => ({
    classSessionId: "session_donegal",
    seatNumber,
    cashAmountMinor: 2100,
    creditFunding: "NONE" as const,
    existingCreditGrantId: null,
  })),
  waitlistClaimId: null,
  introEligibilityRequired: false,
  benefit: null,
  renewal: null,
})

assert.equal(plan.currency, "eur")
assert.equal(plan.seats.length, 3)
assert.match(hashBookingSettlementPlan(plan), /^[0-9a-f]{64}$/)
assert.equal(
  hashBookingSettlementPlan(plan),
  hashBookingSettlementPlan(
    parseBookingSettlementPlan({
      seats: plan.seats,
      bookingType: plan.bookingType,
      clientId: plan.clientId,
      currency: plan.currency,
      version: plan.version,
      benefit: plan.benefit,
      renewal: plan.renewal,
      waitlistClaimId: plan.waitlistClaimId,
      studioId: plan.studioId,
      introEligibilityRequired: plan.introEligibilityRequired,
      paymentAmountMinor: plan.paymentAmountMinor,
      locationId: plan.locationId,
    })
  ),
  "settlement hashes must be independent of object property order"
)

const recurringFloatingPointPlan = buildBookingSettlementPlan({
  studioId: "studio_reformed",
  clientId: "client_roisin",
  locationId: "location_donegal",
  currency: "EUR",
  paymentAmountMinor: 3060,
  bookingType: "recurring",
  seats: [
    {
      classSessionId: "session_donegal_weekly",
      seatNumber: 1,
      cashAmountMinor: 0,
      creditFunding: "PURCHASED",
      existingCreditGrantId: null,
    },
  ],
  waitlistClaimId: null,
  introEligibilityRequired: false,
  benefit: {
    kind: "MEMBERSHIP",
    title: "Weekly Membership",
    creditsPurchased: 1,
    startsAt: "2026-08-08T19:23:41.749Z",
    expiresAt: "2026-08-15T19:23:41.749Z",
    amountPaidMajor: 30.6,
  },
  renewal: {
    kind: "MEMBERSHIP",
    title: "Weekly Membership",
    description: "1 class credit every 1 week.",
    pricePerCycleMajor: 36 * 0.85,
    billingInterval: "week",
    billingIntervalCount: 1,
    creditsPerInterval: 1,
    currentIntervalStart: "2026-08-08T19:23:41.749Z",
    currentIntervalEnd: "2026-08-15T19:23:41.749Z",
    nextChargeAt: "2026-08-15T19:23:41.749Z",
  },
})
assert.equal(
  recurringFloatingPointPlan.renewal?.pricePerCycleMajor,
  30.6,
  "recurring prices must be normalized to the currency minor unit before hashing"
)
assert.equal(
  hashBookingSettlementPlan(recurringFloatingPointPlan),
  hashBookingSettlementPlan(
    parseBookingSettlementPlan({
      ...recurringFloatingPointPlan,
      renewal: {
        ...recurringFloatingPointPlan.renewal,
        pricePerCycleMajor: 30.6,
      },
    })
  ),
  "JSONB monetary normalization must not change a recurring settlement hash"
)

assert.throws(
  () =>
    parseBookingSettlementPlan({
      ...plan,
      seats: [plan.seats[0], plan.seats[0]],
    }),
  /duplicate seat/
)
assert.throws(
  () =>
    parseBookingSettlementPlan({
      ...plan,
      seats: [{ ...plan.seats[0], seatNumber: 2 }],
    }),
  /contiguous/
)
assert.throws(
  () =>
    parseBookingSettlementPlan({
      ...plan,
      seats: [{ ...plan.seats[0], cashAmountMinor: 0, creditFunding: "PURCHASED" }],
    }),
  /matching settlement benefit/
)

const creditRacePlan = buildBookingSettlementPlan({
  ...plan,
  paymentAmountMinor: 2100,
  seats: [
    {
      classSessionId: "session_donegal",
      seatNumber: 1,
      cashAmountMinor: 0,
      creditFunding: "EXISTING",
      existingCreditGrantId: "grant_at_checkout",
    },
    {
      classSessionId: "session_donegal",
      seatNumber: 2,
      cashAmountMinor: 2100,
      creditFunding: "NONE",
      existingCreditGrantId: null,
    },
  ],
})
assert.equal(
  hasSufficientPlannedExistingCredits({
    plan: creditRacePlan,
    availableByGrantId: new Map([["grant_at_checkout", 1]]),
    legacyAvailable: 0,
  }),
  true
)
assert.equal(
  hasSufficientPlannedExistingCredits({
    plan: creditRacePlan,
    // The grant was refunded/expired/spent while Stripe was completing.
    availableByGrantId: new Map([["grant_at_checkout", 0]]),
    legacyAvailable: 0,
  }),
  false,
  "a checkout credit that disappears before finalization must fail the locked preflight"
)

const settlement = read("src/lib/booking-payment-settlement.ts")
const createIntent = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
const browserConfirmation = read("src/app/api/booking/[subdomain]/confirm-payment/route.ts")
const webhook = read("src/app/api/webhooks/stripe/route.ts")
const schema = read("prisma/schema.prisma")
const migration = read("prisma/sql/add_booking_payment_settlement_plan.sql")

const finalizer = settlement.slice(
  settlement.indexOf("export async function finalizeBookingPaymentSettlement")
)
const sessionLock = finalizer.indexOf("await lockClassSession(tx, classSessionId)")
const paymentLock = finalizer.indexOf('SELECT id FROM "Payment"')
const grantLock = finalizer.indexOf('SELECT id FROM "ClientCreditGrant"')
const clientLock = finalizer.indexOf('SELECT id FROM "Client"')
assert.ok(
  sessionLock >= 0 &&
    sessionLock < paymentLock &&
    paymentLock < grantLock &&
    grantLock < clientLock,
  "settlement must lock sessions -> sorted payments -> sorted grants -> client"
)

assert.match(
  settlement,
  /exactReplay[\s\S]*paymentBookings\.length === currentPlan\.seats\.length[\s\S]*ALREADY_SETTLED/
)
assert.match(
  settlement,
  /if \(paymentBookings\.length > 0\)[\s\S]*PARTIAL_SETTLEMENT_CONFLICT/
)
assert.match(
  settlement,
  /for \(const \[index, seat\] of currentPlan\.seats\.entries\(\)\)[\s\S]*tx\.booking\.create/
)
assert.match(
  settlement,
  /reservePaymentRefundAttempt\(tx,[\s\S]*executeReservedPaymentRefund\(transactionResult\.refundAttemptId\)/
)
assert.match(
  settlement,
  /hasSufficientPlannedExistingCredits[\s\S]*return reserveRollback\("EXISTING_CREDIT_UNAVAILABLE"\)/,
  "a credit/payment race must persist the exact-once rollback before contacting Stripe"
)
assert.match(
  settlement,
  /ExistingCreditUnavailableAfterPreflightError[\s\S]*reserveExistingCreditRaceRollback/,
  "an unexpected late credit-claim failure must roll back seat writes and reserve the same durable refund"
)
assert.match(
  settlement,
  /syncPaymentBackedClientPlanInTransaction\(input\.tx,[\s\S]*upsertClientPackAutoRenewPlan/
)
assert.match(
  settlement,
  /syncPaymentBackedClientPlanInTransaction\(input\.tx,[\s\S]*upsertClientRecurringBookingPlan/
)
assert.match(
  settlement,
  /if \(exactReplay\)[\s\S]*syncSettlementRenewalPlan[\s\S]*ALREADY_SETTLED/,
  "a complete webhook/browser replay must repair a missing plan idempotently"
)
assert.match(
  settlement,
  /if \(currentPlan\.renewal && creditGrantId\)[\s\S]*syncSettlementRenewalPlan/,
  "webhook-first settlement must link its pack/membership plan before commit"
)
assert.match(settlement, /payment\.stripeProcessor !== provider\.processor/)
assert.match(settlement, /payment\.stripeConnectedAccountId !== provider\.accountScopeId/)
assert.match(settlement, /provider\.settlementPlanHash !== payment\.bookingSettlementPlanHash/)

for (const source of [createIntent, browserConfirmation, webhook]) {
  assert.match(source, /bookingSettlementPlan/)
  assert.match(source, /bookingSettlementPlanHash/)
}
assert.match(browserConfirmation, /finalizeBookingPaymentSettlement/)
assert.match(webhook, /finalizeBookingPaymentSettlement/)
assert.ok(
  webhook.indexOf("if (payment.bookingSettlementPlan)") <
    webhook.indexOf('const bookingType = paymentIntent.metadata?.bookingType || "single"'),
  "planned payments must leave the legacy any-booking replay path before it runs"
)
assert.match(
  webhook,
  /plannedSettlement\.kind === "ALREADY_SETTLED"[\s\S]*complete seat set/
)

assert.match(schema, /bookingSettlementPlan\s+Json\?/)
assert.match(schema, /bookingSettlementPlanHash\s+String\?/)
assert.match(migration, /ADD COLUMN IF NOT EXISTS "bookingSettlementPlan" JSONB/)
assert.match(migration, /\^\[0-9a-f\]\{64\}\$/)
assert.match(migration, /"bookingSettlementPlanHash" IS NOT NULL/)
assert.match(migration, /SET LOCAL lock_timeout = '5s'/)
assert.match(migration, /FROM pg_constraint/)
assert.doesNotMatch(
  migration,
  /DROP CONSTRAINT IF EXISTS "Payment_bookingSettlementPlan_pair_check"/,
  "an autocommitted unconditional drop could leave settlement evidence unconstrained"
)
assert.match(
  migration,
  /END\s+\$\$;[\s\S]*COMMIT;[\s\S]*BEGIN;[\s\S]*VALIDATE CONSTRAINT/,
  "constraint validation must run after the short structural transaction releases its lock"
)

console.log("booking payment settlement logic tests passed")
