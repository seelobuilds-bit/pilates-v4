import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import Stripe from "stripe"

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) return
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2]
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2")
      .replace(/\\n/g, "\n")
  }
}

loadEnvFile(path.join(process.cwd(), ".env.local"))
loadEnvFile(path.join(process.cwd(), ".env"))

function databaseIdentity(value: string | undefined) {
  if (!value) return null
  const parsed = new URL(value)
  return `${parsed.username}@${parsed.hostname}${parsed.pathname}`
}

if (process.env.ALLOW_STAGING_DUNNING_E2E !== "true") {
  throw new Error("Set ALLOW_STAGING_DUNNING_E2E=true to run the staging-mutating test")
}
if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
  throw new Error("The dunning E2E test requires a Stripe test-mode secret key")
}
if (
  !databaseIdentity(process.env.DATABASE_URL) ||
  databaseIdentity(process.env.DATABASE_URL) !==
    databaseIdentity(process.env.SUPABASE_STAGING_DIRECT_URL)
) {
  throw new Error("DATABASE_URL must resolve to SUPABASE_STAGING_DIRECT_URL")
}
if (process.env.VERCEL_ENV === "production") {
  throw new Error("The dunning E2E test must never run in a production deployment")
}

// Prevent a real message from leaving the test process when the final retry or
// an authentication failure exercises the member-notification branch.
Object.assign(process.env, {
  RESEND_API_KEY: "",
  NODE_ENV: "test",
  REPORT_AUTO_WARMUP: "false",
  INTERNAL_REBILLING_ENABLED: "true",
  STRIPE_BACKUP_ENABLED: "false",
})

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
const subdomain = `dunning-e2e-${suffix}`
const customerIds: string[] = []
let studioId: string | null = null
let ownerId: string | null = null
let connectedAccountIdForCleanup: string | null = null

async function main() {
  const { db } = await import("../../src/lib/db")
  const {
    processDueClientMembershipRebilling,
    resolveInternalRebillingAccess,
  } = await import(
    "../../src/lib/client-booking-plans"
  )
  const { assessLegacyMembershipRebillingSafety } = await import(
    "../../src/lib/legacy-membership-rebilling-safety"
  )

  const existingStudios = await db.studio.findMany({
    select: { id: true, subdomain: true },
  })
  process.env.INTERNAL_REBILLING_DISABLED_STUDIOS = existingStudios
    .flatMap((studio) => [studio.id, studio.subdomain])
    .join(",")

  const accountSource = await db.studio.findUnique({
    where: { subdomain: "current-demo-admin" },
    select: { stripeAccountId: true },
  })
  const connectedAccountId =
    process.env.E2E_STRIPE_CONNECTED_ACCOUNT_ID || accountSource?.stripeAccountId
  assert.match(connectedAccountId || "", /^acct_[A-Za-z0-9]+$/)
  connectedAccountIdForCleanup = connectedAccountId!
  const connectedAccount = await stripe.accounts.retrieve(connectedAccountId!)
  assert.equal(connectedAccount.charges_enabled, true)

  const owner = await db.user.create({
    data: {
      email: `owner-${suffix}@example.invalid`,
      password: "staging-e2e-no-login",
      firstName: "Dunning",
      lastName: "E2E",
      role: "OWNER",
    },
  })
  ownerId = owner.id
  const studio = await db.studio.create({
    data: {
      name: "Dunning E2E",
      subdomain,
      ownerId: owner.id,
      stripeChargesEnabled: true,
      stripeCurrency: "gbp",
      backupStripeEnabled: false,
    },
  })
  studioId = studio.id
  // The worker now fails closed unless a studio is explicitly allowlisted.
  // Keep every pre-existing studio disabled and permit only this disposable
  // test studio for the lifetime of this process.
  process.env.INTERNAL_REBILLING_ALLOWED_STUDIOS = [studio.id, studio.subdomain].join(",")
  await db.systemEmailTemplate.create({
    data: {
      studioId: studio.id,
      type: "PAYMENT_FAILED",
      name: "Dunning E2E payment action",
      subject: "Payment action required",
      body: "Hi {{firstName}}, update your saved payment method: {{updatePaymentUrl}}",
      htmlBody: "<p>Hi {{firstName}}, update your saved payment method: {{updatePaymentUrl}}</p>",
      variables: ["firstName", "updatePaymentUrl"],
      isEnabled: true,
    },
  })

  const requestOptions: Stripe.RequestOptions = {
    stripeAccount: connectedAccountId!,
  }

  async function createPlan(input: {
    label: string
    paymentMethodFixture: string
    dueAt: Date
  }) {
    const customer = await stripe.customers.create(
      {
        email: `${input.label}-${suffix}@example.invalid`,
        metadata: { source: "membership_dunning_staging_e2e", run: suffix },
      },
      requestOptions
    )
    customerIds.push(customer.id)
    const paymentMethod = await stripe.paymentMethods.attach(
      input.paymentMethodFixture,
      { customer: customer.id },
      requestOptions
    )
    const client = await db.client.create({
      data: {
        email: `${input.label}-${suffix}@example.invalid`,
        firstName: "Dunning",
        lastName: input.label,
        studioId: studio.id,
        stripeCustomerId: customer.id,
      },
    })
    const plan = await db.clientBookingPlan.create({
      data: {
        kind: "MEMBERSHIP",
        status: "active",
        title: `${input.label} membership E2E`,
        autoRenew: true,
        creditsPerInterval: 2,
        creditsUsedInInterval: 2,
        pricePerCycle: 1,
        currency: "gbp",
        billingInterval: "month",
        billingIntervalCount: 1,
        startDate: new Date("1999-12-01T00:00:00.000Z"),
        currentIntervalStart: new Date(input.dueAt.getTime() - 31 * 24 * 60 * 60 * 1000),
        currentIntervalEnd: input.dueAt,
        nextChargeAt: input.dueAt,
        stripePaymentMethodId: paymentMethod.id,
        stripeConnectedAccountId: connectedAccountId!,
        stripeCustomerId: customer.id,
        stripeProcessor: "PRIMARY",
        studioId: studio.id,
        clientId: client.id,
        metadata: { stagingDunningE2E: suffix },
      },
    })
    return { client, customer, plan }
  }

  const softRunNow = new Date()
  const softDueAt = new Date(softRunNow.getTime() - 5 * 60 * 1000)
  const softPeriodEnd = new Date(softDueAt)
  softPeriodEnd.setMonth(softPeriodEnd.getMonth() + 1)
  const soft = await createPlan({
    label: "soft",
    paymentMethodFixture: "pm_card_chargeCustomerFail",
    dueAt: softDueAt,
  })
  const softFirst = await processDueClientMembershipRebilling(1, { now: softRunNow })
  assert.equal(softFirst.claimed, 1)
  assert.equal(softFirst.failed, 1)
  let softAttempts = await db.membershipBillingAttempt.findMany({
    where: { clientBookingPlanId: soft.plan.id },
    orderBy: { attemptNumber: "asc" },
  })
  assert.equal(softAttempts.length, 1)
  assert.equal(softAttempts[0].failureBucket, "SOFT")
  assert.equal(softAttempts[0].retryDecision, "RETRY_SCHEDULED")
  assert.equal(softAttempts[0].billingPeriodEnd?.toISOString(), softPeriodEnd.toISOString())
  const softPlanAfterFirstFailure = await db.clientBookingPlan.findUniqueOrThrow({
    where: { id: soft.plan.id },
  })
  assert.ok(
    softPlanAfterFirstFailure.metadata &&
      typeof softPlanAfterFirstFailure.metadata === "object" &&
      !Array.isArray(softPlanAfterFirstFailure.metadata)
  )
  const softFirstFailureState = (
    softPlanAfterFirstFailure.metadata as Record<string, Record<string, unknown>>
  ).membershipRebilling
  assert.equal(typeof softFirstFailureState.firstFailedAt, "string")
  const softFirstFailedAt = new Date(String(softFirstFailureState.firstFailedAt))

  // The next retry is still in the future. Polling the worker must not make a
  // second Stripe request before the exact retry window opens.
  await processDueClientMembershipRebilling(1, {
    now: new Date(softRunNow.getTime() + 30 * 1000),
  })
  assert.equal(
    await db.membershipBillingAttempt.count({ where: { clientBookingPlanId: soft.plan.id } }),
    1
  )

  for (const [days, expectedAttempts] of [
    [3, 2],
    [5, 3],
    [7, 4],
  ] as const) {
    const retryDueAt = new Date(
      softFirstFailedAt.getTime() + days * 24 * 60 * 60 * 1000
    )
    const retryPlan = await db.clientBookingPlan.findUniqueOrThrow({
      where: { id: soft.plan.id },
      include: { studio: { select: { id: true, subdomain: true } } },
    })
    const retryNow = new Date(retryDueAt.getTime() + 30 * 1000)
    assert.equal(resolveInternalRebillingAccess(retryPlan.studio).ok, true)
    const retrySafety = assessLegacyMembershipRebillingSafety({
      plan: retryPlan,
      now: retryNow,
      initialDueWindowHours: 24,
    })
    assert.equal(
      retrySafety.eligible,
      true,
      `the fixture must enter an exact, safe retry window before invoking the worker (${retrySafety.reason})`
    )
    const retryResult = await processDueClientMembershipRebilling(1, {
      now: retryNow,
    })
    assert.equal(retryResult.claimed, 1)
    softAttempts = await db.membershipBillingAttempt.findMany({
      where: { clientBookingPlanId: soft.plan.id },
      orderBy: { attemptNumber: "asc" },
    })
    assert.equal(softAttempts.length, expectedAttempts)
    assert.equal(softAttempts.at(-1)?.attemptNumber, expectedAttempts)
    assert.equal(
      softAttempts.at(-1)?.billingPeriodEnd?.toISOString(),
      softPeriodEnd.toISOString()
    )
  }
  const softFinalPlan = await db.clientBookingPlan.findUniqueOrThrow({
    where: { id: soft.plan.id },
  })
  assert.equal(softFinalPlan.status, "paused")
  assert.equal(softFinalPlan.nextChargeAt, null)
  assert.equal(softAttempts.at(-1)?.retryDecision, "SUBSCRIPTION_PAUSED")
  assert.ok(softAttempts.at(-1)?.memberNotificationSentAt)
  assert.equal(new Set(softAttempts.map((attempt) => attempt.stripePaymentIntentId)).size, 4)

  const authentication = await createPlan({
    label: "authentication",
    paymentMethodFixture: "pm_card_authenticationRequired",
    dueAt: new Date(Date.now() - 3 * 60 * 1000),
  })
  await processDueClientMembershipRebilling(1)
  const authenticationAttempt = await db.membershipBillingAttempt.findFirstOrThrow({
    where: { clientBookingPlanId: authentication.plan.id },
  })
  const authenticationPlan = await db.clientBookingPlan.findUniqueOrThrow({
    where: { id: authentication.plan.id },
  })
  assert.equal(authenticationAttempt.failureBucket, "PERMANENT")
  assert.equal(authenticationAttempt.retryDecision, "AUTHENTICATION_REQUIRED")
  assert.ok(authenticationAttempt.memberNotificationSentAt)
  assert.equal(authenticationPlan.status, "authentication_required")
  assert.equal(authenticationPlan.nextChargeAt, null)

  const successDueAt = new Date(Date.now() - 60 * 1000)
  const successPeriodEnd = new Date(successDueAt)
  successPeriodEnd.setMonth(successPeriodEnd.getMonth() + 1)
  const success = await createPlan({
    label: "success",
    paymentMethodFixture: "pm_card_visa",
    dueAt: successDueAt,
  })
  const successResult = await processDueClientMembershipRebilling(1)
  assert.equal(successResult.charged, 1)
  const successAttempt = await db.membershipBillingAttempt.findFirstOrThrow({
    where: { clientBookingPlanId: success.plan.id },
  })
  const successPlan = await db.clientBookingPlan.findUniqueOrThrow({
    where: { id: success.plan.id },
  })
  const successGrant = await db.clientCreditGrant.findFirstOrThrow({
    where: { clientBookingPlanId: success.plan.id },
  })
  assert.equal(successAttempt.status, "SUCCEEDED")
  assert.equal(successAttempt.retryDecision, "PAID")
  assert.equal(successPlan.status, "active")
  assert.equal(successPlan.currentIntervalStart?.toISOString(), successDueAt.toISOString())
  assert.equal(successPlan.currentIntervalEnd?.toISOString(), successPeriodEnd.toISOString())
  assert.equal(successGrant.expiresAt?.toISOString(), successPeriodEnd.toISOString())

  async function cleanupDatabase() {
    if (!studioId) return
    const cleanupStudioId = studioId
    // Keep cleanup outside a broad transaction. The application Prisma client
    // also updates report-freshness metadata after commerce mutations; wrapping
    // both clients in one transaction can make their lock order deadlock.
    await db.clientCreditLedger.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.clientCreditGrant.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.membershipBillingAttempt.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.payment.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.clientBookingPlan.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.client.deleteMany({ where: { studioId: cleanupStudioId } })
    await db.studio.delete({ where: { id: cleanupStudioId } })
    if (ownerId) await db.user.delete({ where: { id: ownerId } })
    studioId = null
    ownerId = null
  }

  await cleanupDatabase()
  for (const customerId of customerIds) {
    await stripe.customers.del(customerId, requestOptions)
  }
  customerIds.length = 0
  await db.$disconnect()
  console.log("membership dunning staging E2E passed", {
    softAttempts: softAttempts.length,
    authenticationAttempts: 1,
    successfulRenewals: successResult.charged,
    cleanup: "complete",
  })
}

main().catch(async (error) => {
  console.error(error)
  process.exitCode = 1
  try {
    const { db } = await import("../../src/lib/db")
    if (studioId) {
      await db.clientCreditLedger.deleteMany({ where: { studioId } })
      await db.clientCreditGrant.deleteMany({ where: { studioId } })
      await db.membershipBillingAttempt.deleteMany({ where: { studioId } })
      await db.payment.deleteMany({ where: { studioId } })
      await db.clientBookingPlan.deleteMany({ where: { studioId } })
      await db.client.deleteMany({ where: { studioId } })
      await db.studio.delete({ where: { id: studioId } })
    }
    if (ownerId) await db.user.delete({ where: { id: ownerId } })
    await db.$disconnect()
  } catch (cleanupError) {
    console.error("Database cleanup failed", cleanupError)
  }
  if (connectedAccountIdForCleanup) {
    const cleanupAccountId = connectedAccountIdForCleanup
    for (const customerId of customerIds) {
      await stripe.customers
        .del(customerId, { stripeAccount: cleanupAccountId })
        .catch(() => undefined)
    }
  }
})
