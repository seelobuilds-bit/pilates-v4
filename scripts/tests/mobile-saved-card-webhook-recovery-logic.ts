import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  parseMobileSavedCardRecoveryMetadata,
} from "../../src/lib/mobile-saved-card-recovery-metadata"

const baseMetadata = {
  source: "mobile_card_on_file_booking",
  currentStripeProcessor: "primary",
  paymentId: "payment_1",
  bookingId: "booking_1",
  studioId: "studio_1",
  clientId: "client_1",
  classSessionId: "session_1",
  classTypeId: "class_type_1",
  locationId: "location_1",
  bookingType: "single",
  offerId: "single",
  offerLabel: "Single class",
  creditsPurchased: "1",
  packSize: "",
  autoRenew: "false",
  packExpiresAfterDays: "",
  unitClassPriceMinor: "2500",
}

assert.deepEqual(
  parseMobileSavedCardRecoveryMetadata(baseMetadata, "PRIMARY"),
  {
    paymentId: "payment_1",
    bookingId: "booking_1",
    studioId: "studio_1",
    clientId: "client_1",
    classSessionId: "session_1",
    classTypeId: "class_type_1",
    locationId: "location_1",
    bookingType: "single",
    offerId: "single",
    offerLabel: "Single class",
    creditsPurchased: 1,
    autoRenew: false,
    packExpiresAfterDays: null,
    unitClassPriceMinor: 2500,
  }
)

const packMetadata = parseMobileSavedCardRecoveryMetadata(
  {
    ...baseMetadata,
    currentStripeProcessor: "backup",
    bookingType: "pack",
    offerId: "pack_5",
    offerLabel: "Five pack",
    creditsPurchased: "5",
    packSize: "5",
    autoRenew: "true",
    packExpiresAfterDays: "90",
  },
  "BACKUP"
)
assert.equal(packMetadata.bookingType, "pack")
assert.equal(packMetadata.creditsPurchased, 5)
assert.equal(packMetadata.packExpiresAfterDays, 90)
assert.throws(
  () => parseMobileSavedCardRecoveryMetadata(baseMetadata, "BACKUP"),
  /processor metadata/
)
assert.throws(
  () =>
    parseMobileSavedCardRecoveryMetadata(
      { ...baseMetadata, creditsPurchased: "2" },
      "PRIMARY"
    ),
  /single-booking metadata is inconsistent/
)
assert.throws(
  () =>
    parseMobileSavedCardRecoveryMetadata(
      {
        ...baseMetadata,
        bookingType: "pack",
        creditsPurchased: "5",
        packSize: "4",
      },
      "PRIMARY"
    ),
  /pack size does not match/
)

const webhookSource = readFileSync(
  join(process.cwd(), "src/app/api/webhooks/stripe/route.ts"),
  "utf8"
)
const recoverySource = readFileSync(
  join(process.cwd(), "src/lib/mobile-saved-card-webhook-recovery.ts"),
  "utf8"
)

const resolverStart = webhookSource.indexOf(
  "async function resolveSucceededPaymentIntentPayment"
)
const handlerStart = webhookSource.indexOf(
  "async function handlePaymentSucceeded"
)
const genericRecoveryStart = webhookSource.indexOf(
  "async function recoverSucceededBookingPaymentIntent"
)
assert.ok(resolverStart >= 0 && handlerStart > resolverStart)
assert.ok(genericRecoveryStart > handlerStart)
const resolver = webhookSource.slice(resolverStart, handlerStart)
const handler = webhookSource.slice(handlerStart, genericRecoveryStart)

assert.match(
  resolver,
  /stripePaymentIntentId: paymentIntent\.id[\s\S]*metadata\?\.source !== MOBILE_SAVED_CARD_BOOKING_SOURCE[\s\S]*where: \{ id: metadata\.paymentId \}/,
  "only mobile saved-card intents may fall back to their exact local paymentId"
)
assert.match(
  resolver,
  /origin !== "BOOKING"[\s\S]*collectionMethod !== "CARD_ON_FILE"[\s\S]*studioId !== metadata\.studioId[\s\S]*clientId !== metadata\.clientId[\s\S]*stripeProcessor !== context\.processor[\s\S]*stripeConnectedAccountId !== context\.accountScopeId/,
  "metadata fallback must verify local purpose, tenant, processor and account"
)
assert.match(resolver, /assertExactSucceededPaymentIntentForPayment/)
assert.ok(
  handler.indexOf("recoverSucceededClientBookingPlanRenewalPayment") <
    handler.indexOf("resolveSucceededPaymentIntentPayment"),
  "renewal recovery must claim its PaymentIntent before generic lookup"
)
assert.ok(
  handler.indexOf("recoverMobileSavedCardBookingPayment") <
    handler.indexOf("const { clientId, studioId, classSessionId }"),
  "mobile saved-card reservations must use their dedicated settlement before generic recovery"
)

const classLock = recoverySource.indexOf("await lockClassSession")
const bookingLock = recoverySource.indexOf('SELECT id FROM "Booking"')
const paymentLock = recoverySource.indexOf('SELECT id FROM "Payment"')
assert.ok(classLock >= 0 && classLock < bookingLock && bookingLock < paymentLock)
assert.match(
  recoverySource,
  /payment\.origin !== "BOOKING"[\s\S]*payment\.collectionMethod !== "CARD_ON_FILE"[\s\S]*payment\.studioId !== metadata\.studioId[\s\S]*payment\.clientId !== metadata\.clientId[\s\S]*payment\.stripeProcessor !== processor[\s\S]*payment\.stripeConnectedAccountId !== accountScopeId/
)
assert.match(
  recoverySource,
  /paymentIntent\.amount !== payment\.amount[\s\S]*paymentIntent\.amount_received !== payment\.amount[\s\S]*normalizeCurrencyCode\(paymentIntent\.currency\)/
)
assert.match(
  recoverySource,
  /customerMapping\.stripeProcessor !== processor[\s\S]*customerMapping\.stripeCustomerId !== stripeCustomerId/
)
assert.match(
  recoverySource,
  /paymentBookings\.length !== 1[\s\S]*paymentBookings\[0\]\?\.id !== booking\.id/
)
assert.match(
  recoverySource,
  /BLOCKING_REFUND_STATUSES[\s\S]*payment\.status === "REFUNDED"[\s\S]*payment\.status === "PARTIALLY_REFUNDED"[\s\S]*blockingRefund/
)
assert.ok(
  recoverySource.indexOf('booking.status === "CONFIRMED"') <
    recoverySource.indexOf("await grantClientCredits"),
  "a webhook replay must stop before any new grant"
)
assert.match(
  recoverySource,
  /booking\.status === "CONFIRMED"[\s\S]*const replayGrants = await tx\.clientCreditGrant\.findMany[\s\S]*paymentId: payment\.id[\s\S]*bookingId: booking\.id[\s\S]*kind: "PAYMENT_REPLAY" as const,[\s\S]*creditGrantId: replayGrants\[0\]\.id/,
  "an exact existing payment-backed grant must be returned so replay can repair a missing pack plan"
)
assert.ok(
  recoverySource.lastIndexOf("await syncRecoveredPackPlan") <
    recoverySource.indexOf('if (result.kind !== "BOOKED")'),
  "pack-plan repair must run before a non-BOOKED webhook replay returns"
)
assert.match(
  recoverySource,
  /paymentGrants\.length > 0 \|\| paymentLedger\.length > 0[\s\S]*MOBILE_SAVED_CARD_ENTITLEMENT_STATE_AMBIGUOUS/
)
assert.match(
  recoverySource,
  /status: "CONFIRMED"[\s\S]*await grantClientCredits[\s\S]*await decrementClientCredit/
)
assert.match(
  recoverySource,
  /stripePaymentIntentId: paymentIntent\.id[\s\S]*stripeChargeId: chargeId/
)
assert.match(
  recoverySource,
  /reservePaymentRefundAttempt[\s\S]*executeReservedPaymentRefund/
)
assert.doesNotMatch(
  recoverySource,
  /paymentIntents\.create/,
  "webhook recovery must never create a second charge"
)

console.log("Mobile saved-card webhook recovery logic passed")
