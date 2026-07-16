import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const route = readFileSync(
  join(
    process.cwd(),
    "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts"
  ),
  "utf8"
)
const bookingPlans = readFileSync(
  join(process.cwd(), "src/lib/client-booking-plans.ts"),
  "utf8"
)

const stripeReadIndex = route.indexOf("stripe.paymentIntents.retrieve")
const transactionIndex = route.indexOf("const result = await db.$transaction")
const lockIndex = route.indexOf('FROM "Payment" WHERE id = ${payment.id} FOR UPDATE')
const lockedRereadIndex = route.indexOf("const lockedPayment = await tx.payment.findFirst")

assert.ok(stripeReadIndex >= 0, "confirmation must verify the PaymentIntent with Stripe")
assert.ok(transactionIndex > stripeReadIndex, "the grant transaction must follow Stripe verification")
assert.ok(lockIndex > transactionIndex, "the grant transaction must lock the exact payment")
assert.ok(lockedRereadIndex > lockIndex, "payment and refund state must be reread after locking")

const grantTransaction = route.slice(
  transactionIndex,
  route.indexOf('if (result.kind === "PAYMENT_MISSING")', transactionIndex)
)

assert.match(grantTransaction, /studioId: studio\.id,[\s\S]*clientId,/)
assert.match(
  grantTransaction,
  /refunds: \{[\s\S]*status: \{ notIn: \["FAILED", "CANCELED"\] \}/,
  "every committed or in-flight refund row must block entitlement activation"
)
assert.match(
  grantTransaction,
  /lockedPayment\.status === "REFUNDED"[\s\S]*lockedPayment\.status === "PARTIALLY_REFUNDED"/
)
assert.ok(
  grantTransaction.indexOf('lockedPayment.status === "REFUNDED"') <
    grantTransaction.indexOf("await tx.payment.update"),
  "refunded states must be rejected before SUCCEEDED can be written"
)
const refundConflictIndex = grantTransaction.indexOf("lockedPayment.refunds.length > 0")
const paymentSucceededWriteIndex = grantTransaction.indexOf("await tx.payment.update")
const grantLockIndex = grantTransaction.indexOf('FROM "ClientCreditGrant"')
const grantRereadIndex = grantTransaction.indexOf("const [paymentCreditGrants, paymentCreditLedger]")

assert.ok(refundConflictIndex >= 0, "refund ledger conflicts must be handled explicitly")
assert.ok(
  refundConflictIndex < paymentSucceededWriteIndex,
  "a refund conflict must be rejected before Payment or entitlements are changed"
)
assert.match(grantTransaction, /kind: "PAYMENT_REFUND_CONFLICT" as const/)
assert.match(route, /reason: "PAYMENT_REFUND_CONFLICT"/)
assert.ok(grantLockIndex > refundConflictIndex, "refund state must be checked before grant locking")
assert.ok(grantRereadIndex > grantLockIndex, "grant state must be reread after its row lock")
assert.match(
  grantTransaction,
  /SELECT id FROM "ClientCreditGrant"[\s\S]*ORDER BY id FOR UPDATE/,
  "all payment grants must be locked in stable order before any plan lock"
)
assert.ok(
  grantTransaction.indexOf("const alreadyGranted = Boolean(existingGrant || paymentCreditLedger.length > 0)") <
    grantTransaction.indexOf("await grantClientCredits"),
  "an exact payment-linked grant or credit ledger must prevent a duplicate grant"
)
assert.match(grantTransaction, /if \(!alreadyGranted\) \{[\s\S]*await grantClientCredits/)
assert.match(
  grantTransaction,
  /kind: alreadyGranted \? "ALREADY_GRANTED" as const : "GRANTED" as const/
)

assert.doesNotMatch(
  route.slice(0, transactionIndex),
  /payment\.status === "SUCCEEDED"[\s\S]*payment\.creditLedger/,
  "retries must enter the locked transaction so they can recover the existing grant ID"
)
const packPlanIndex = grantTransaction.indexOf("await upsertClientPackAutoRenewPlan")
const membershipPlanIndex = grantTransaction.indexOf("await upsertClientRecurringBookingPlan")
const grantPlanLinkIndex = grantTransaction.indexOf("await tx.clientCreditGrant.updateMany")
const ledgerPlanLinkIndex = grantTransaction.indexOf("await tx.clientCreditLedger.updateMany")

assert.ok(packPlanIndex >= 0, "pack plan must be created inside the payment transaction")
assert.ok(membershipPlanIndex >= 0, "membership plan must be created inside the payment transaction")
assert.ok(grantLockIndex < packPlanIndex, "existing grants must lock before PACK identity locks")
assert.ok(grantLockIndex < membershipPlanIndex, "existing grants must lock before MEMBERSHIP identity locks")
assert.ok(grantPlanLinkIndex > membershipPlanIndex, "the exact grant must be linked before the payment lock is released")
assert.ok(ledgerPlanLinkIndex > grantPlanLinkIndex, "the payment ledger must be linked before the payment lock is released")
assert.match(grantTransaction, /upsertClientPackAutoRenewPlan\([\s\S]*?\}, \{ tx \}\)/)
assert.match(grantTransaction, /upsertClientRecurringBookingPlan\([\s\S]*?\}, \{ tx \}\)/)
assert.match(
  grantTransaction,
  /clientBookingPlanId: true[\s\S]*const linkedPlanId = existingGrant\?\.clientBookingPlanId \|\| null/,
  "replays must recover the exact existing plan link"
)
assert.match(
  grantTransaction,
  /const shouldRecoverPlan = Boolean\([\s\S]*!linkedPlanId[\s\S]*grantCanRecoverPlan/,
  "plan creation is allowed only when an eligible payment grant truly has no plan link"
)
assert.match(grantTransaction, /shouldRecoverPlan &&[\s\S]*bookingType === "pack"/)
assert.match(grantTransaction, /else if \(shouldRecoverPlan && bookingType === "recurring"\)/)
assert.match(
  grantTransaction,
  /if \(planSynced && planId && grantId\)/,
  "an already-linked replay must not relink or mutate its plan"
)
assert.doesNotMatch(
  route.slice(route.indexOf('if (result.kind === "PAYMENT_MISSING")')),
  /await upsertClient(?:PackAutoRenew|RecurringBooking)Plan/,
  "plan creation must not happen after the Payment transaction commits"
)

assert.match(
  bookingPlans,
  /SELECT id FROM "Client" WHERE id = \$\{input\.clientId\} AND "studioId" = \$\{input\.studioId\} FOR UPDATE/,
  "plan identity must be serialized by the exact client row"
)
assert.match(bookingPlans, /if \(options\?\.tx\) \{[\s\S]*return execute\(options\.tx\)/)
assert.match(bookingPlans, /return db\.\$transaction\(execute, \{ maxWait: 10_000, timeout: 30_000 \}\)/)
assert.match(
  bookingPlans,
  /const plan = await withClientBookingPlanIdentityLock\(input, options, async \(tx\) => \{/,
  "PACK and MEMBERSHIP find-or-create operations must share the identity lock transaction"
)
assert.match(route, /if \(result\.planSynced\) \{[\s\S]*reconcileFullyRefundedPaymentCreditEntitlements/)
assert.match(route, /reconcileFullyRefundedPaymentCreditEntitlements\(payment\.id\)/)

assert.match(
  bookingPlans,
  /processor === STRIPE_PROCESSOR_BACKUP[\s\S]*"stripeProcessor" = \$\{STRIPE_PROCESSOR_BACKUP\}/,
  "backup plan identity must match only BACKUP plans"
)
assert.match(
  bookingPlans,
  /"stripeProcessor" = \$\{STRIPE_PROCESSOR_PRIMARY\} OR "stripeProcessor" IS NULL/,
  "primary plan identity must include PRIMARY and legacy null-primary rows"
)
assert.equal(
  bookingPlans.match(/bookingPlanProcessorIdentitySql\(stripeProcessor\)/g)?.length,
  2,
  "PACK and MEMBERSHIP upserts must both isolate plan identity by processor"
)
assert.equal(
  bookingPlans.match(/AND \$\{processorIdentity\}/g)?.length,
  2,
  "both plan lookups must apply their processor identity predicate"
)
assert.match(
  bookingPlans,
  /kind = 'PACK'[\s\S]*status IN \('active', 'pending_payment', 'ending'\)[\s\S]*AND \$\{processorIdentity\}/,
  "a backup pack purchase must not overwrite a primary or cancelled pack plan"
)
assert.match(
  bookingPlans,
  /kind = 'MEMBERSHIP'[\s\S]*status IN \('active', 'pending_payment', 'ending'\)[\s\S]*AND \$\{processorIdentity\}/,
  "a backup membership purchase must not overwrite a primary membership plan"
)

console.log("credit purchase confirmation race regression checks passed")
