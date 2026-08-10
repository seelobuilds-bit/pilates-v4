import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertBackupStripeAccountOwnership,
  assertStripePaymentRouteCanCharge,
  getBackupStripeConfiguration,
  getStripeRequestOptions,
  isBackupStripeEnabledForStudio,
  isBackupStripeRequestedForStudio,
  isStripeProcessorChargeEnabledForStudio,
  resolveStripePaymentRoute,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "../../src/lib/stripe-payment-processor"
import { resolvePaymentBackedPlanRenewalPolicy } from "../../src/lib/payment-backed-plan-renewal-policy"
import { classifyBackupSubscriptionForFailback } from "../../src/lib/backup-stripe-failback"
import {
  resolveExpectedBackupWalletDomains,
  summarizeStripeWalletDomains,
} from "../../src/lib/stripe-wallet-readiness"

const root = process.cwd()
const ENV_KEYS = [
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_CONNECT_WEBHOOK_SECRET",
  "VERCEL_ENV",
  "STRIPE_BACKUP_ENABLED",
  "STRIPE_BACKUP_ACCOUNT_ID",
  "STRIPE_BACKUP_SECRET_KEY",
  "STRIPE_BACKUP_PUBLISHABLE_KEY",
  "STRIPE_BACKUP_WEBHOOK_SECRET",
  "STRIPE_BACKUP_PAYMENT_METHOD_DOMAINS",
  "NEXTAUTH_URL",
  "NEXT_PUBLIC_APP_URL",
  "APP_BASE_URL",
] as const

type EnvKey = (typeof ENV_KEYS)[number]
type RoutableStudio = Parameters<typeof resolveStripePaymentRoute>[0]
type StripeAccountFixture = NonNullable<RoutableStudio["stripeAccounts"]>[number]

const originalEnv = new Map<EnvKey, string | undefined>(
  ENV_KEYS.map((key) => [key, process.env[key]])
)

function setTestEnv(values: Partial<Record<EnvKey, string>>) {
  for (const key of ENV_KEYS) delete process.env[key]
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) process.env[key] = value
  }
}

function validBackupEnv() {
  return {
    STRIPE_SECRET_KEY: "sk_test_primary",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_primary",
    STRIPE_WEBHOOK_SECRET: "whsec_primary",
    STRIPE_BACKUP_ENABLED: "true",
    STRIPE_BACKUP_ACCOUNT_ID: "acct_backup123",
    STRIPE_BACKUP_SECRET_KEY: "sk_test_backup",
    STRIPE_BACKUP_PUBLISHABLE_KEY: "pk_test_backup",
    STRIPE_BACKUP_WEBHOOK_SECRET: "whsec_backup",
  } satisfies Partial<Record<EnvKey, string>>
}

function stripeAccount(overrides: Partial<StripeAccountFixture>) {
  return {
    id: overrides.id || "record_default",
    label: overrides.label || "Primary",
    stripeAccountId: overrides.stripeAccountId || "acct_primary",
    currency: overrides.currency || "eur",
    locationId: overrides.locationId ?? null,
    isDefault: overrides.isDefault ?? false,
    chargesEnabled: overrides.chargesEnabled ?? true,
    payoutsEnabled: overrides.payoutsEnabled ?? true,
    onboardingComplete: overrides.onboardingComplete ?? true,
    disabledAt: overrides.disabledAt ?? null,
    status: overrides.status || "ACTIVE",
  }
}

const restrictedMultiCurrencyStudio: RoutableStudio = {
  id: "studio_reformed",
  subdomain: "Reformed",
  stripeAccountId: "acct_primary_legacy",
  stripeChargesEnabled: false,
  backupStripeEnabled: true,
  stripePayoutsEnabled: false,
  stripeOnboardingComplete: false,
  stripeCurrency: "eur",
  multiStripeAccountsAllowed: true,
  multiStripeAccountsEnabled: true,
  stripeAccounts: [
    stripeAccount({
      id: "record_gbp",
      label: "Northern Ireland GBP",
      stripeAccountId: "acct_primary_gbp",
      currency: "gbp",
      locationId: "loc_ni",
      chargesEnabled: false,
      payoutsEnabled: false,
      onboardingComplete: false,
      status: "RESTRICTED",
    }),
    stripeAccount({
      id: "record_eur",
      label: "Ireland EUR",
      stripeAccountId: "acct_primary_eur",
      currency: "eur",
      locationId: "loc_ie",
      isDefault: true,
      chargesEnabled: false,
      payoutsEnabled: false,
      onboardingComplete: false,
      status: "RESTRICTED",
    }),
  ],
}

const activePrimaryStudio: RoutableStudio = {
  ...restrictedMultiCurrencyStudio,
  id: "studio_primary",
  subdomain: "primary-studio",
  stripeAccountId: "acct_primary_legacy",
  stripeChargesEnabled: true,
  backupStripeEnabled: false,
  stripePayoutsEnabled: true,
  stripeOnboardingComplete: true,
  stripeAccounts: [
    stripeAccount({
      id: "record_primary_gbp",
      stripeAccountId: "acct_primary_gbp",
      currency: "gbp",
      locationId: "loc_ni",
    }),
    stripeAccount({
      id: "record_primary_eur",
      stripeAccountId: "acct_primary_eur",
      currency: "eur",
      locationId: "loc_ie",
      isDefault: true,
    }),
  ],
}

function modelBlock(schema: string, modelName: string) {
  const match = schema.match(new RegExp(`model ${modelName} \\{([\\s\\S]*?)\\n\\}`))
  assert.ok(match, `expected Prisma model ${modelName}`)
  return match[1]
}

try {
  assert.doesNotThrow(() =>
    assertBackupStripeAccountOwnership(
      { id: "acct_backup123", charges_enabled: true },
      "acct_backup123"
    )
  )
  assert.throws(
    () =>
      assertBackupStripeAccountOwnership(
        { id: "acct_wrong", charges_enabled: true },
        "acct_backup123"
      ),
    /secret belongs to acct_wrong/
  )
  assert.throws(
    () =>
      assertBackupStripeAccountOwnership(
        { id: "acct_backup123", charges_enabled: false },
        "acct_backup123"
      ),
    /not currently enabled for charges/
  )

  setTestEnv({
    ...validBackupEnv(),
    STRIPE_BACKUP_ENABLED: "false",
  })
  const disabledRoute = resolveStripePaymentRoute(
    { ...activePrimaryStudio, backupStripeEnabled: true },
    { locationId: "loc_ni" }
  )
  assert.equal(disabledRoute.processor, STRIPE_PROCESSOR_PRIMARY)
  assert.equal(disabledRoute.accountScopeId, "acct_primary_gbp")
  assert.equal(disabledRoute.connectedAccountId, "acct_primary_gbp")
  assert.equal(disabledRoute.publishableKey, "pk_test_primary")
  assert.equal(disabledRoute.currency, "gbp")
  assert.equal(disabledRoute.chargesEnabled, true)
  assert.deepEqual(
    getStripeRequestOptions(
      { connectedAccountId: disabledRoute.connectedAccountId },
      { idempotencyKey: "primary-attempt" }
    ),
    { idempotencyKey: "primary-attempt", stripeAccount: "acct_primary_gbp" },
    "primary Connect calls should retain the connected-account header"
  )

  setTestEnv(validBackupEnv())
  const hqDisabledRoute = resolveStripePaymentRoute(activePrimaryStudio, { locationId: "loc_ie" })
  assert.equal(hqDisabledRoute.processor, STRIPE_PROCESSOR_PRIMARY)
  assert.equal(
    isBackupStripeEnabledForStudio(activePrimaryStudio),
    false,
    "backup must not activate until HQ enables the studio"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(STRIPE_PROCESSOR_PRIMARY, activePrimaryStudio),
    true,
    "HQ-disabled studios should retain primary rebilling"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(STRIPE_PROCESSOR_BACKUP, activePrimaryStudio),
    false,
    "HQ-disabled studios should not use backup rebilling"
  )

  setTestEnv(validBackupEnv())
  assert.equal(
    getBackupStripeConfiguration().webhookReady,
    true,
    "a valid backup signing secret and runtime identity should enable backup webhook verification"
  )
  assert.equal(
    isBackupStripeEnabledForStudio(restrictedMultiCurrencyStudio),
    true,
    "a fully configured HQ-selected emergency account should take new one-time payments"
  )
  assert.equal(
    isBackupStripeRequestedForStudio(restrictedMultiCurrencyStudio),
    true,
    "the HQ emergency stop must not depend on a later charge-readiness check"
  )
  const activePrimaryMovedToBackup = { ...activePrimaryStudio, backupStripeEnabled: true }
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_PRIMARY,
      activePrimaryMovedToBackup
    ),
    false,
    "HQ backup activation should pause existing primary rebilling"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_BACKUP,
      activePrimaryMovedToBackup
    ),
    false,
    "the emergency backup rail must never run unattended plan rebilling"
  )

  const nextChargeAt = new Date("2026-08-01T09:00:00.000Z")
  const backupPackRenewalPolicy = resolvePaymentBackedPlanRenewalPolicy({
    stripeProcessor: STRIPE_PROCESSOR_BACKUP,
    kind: "PACK",
    nextChargeAt,
  })
  assert.equal(backupPackRenewalPolicy.status, "active")
  assert.equal(backupPackRenewalPolicy.autoRenew, false)
  assert.equal(backupPackRenewalPolicy.nextChargeAt, null)
  assert.equal(backupPackRenewalPolicy.source, "backup_stripe_one_time")

  const backupMembershipRenewalPolicy = resolvePaymentBackedPlanRenewalPolicy({
    stripeProcessor: STRIPE_PROCESSOR_BACKUP,
    kind: "MEMBERSHIP",
    nextChargeAt,
  })
  assert.equal(backupMembershipRenewalPolicy.status, "ending")
  assert.equal(backupMembershipRenewalPolicy.autoRenew, false)
  assert.equal(backupMembershipRenewalPolicy.nextChargeAt, null)
  assert.equal(backupMembershipRenewalPolicy.source, "backup_stripe_one_time")

  const primaryMembershipRenewalPolicy = resolvePaymentBackedPlanRenewalPolicy({
    stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
    kind: "MEMBERSHIP",
    nextChargeAt,
  })
  assert.equal(primaryMembershipRenewalPolicy.status, "active")
  assert.equal(primaryMembershipRenewalPolicy.autoRenew, true)
  assert.equal(primaryMembershipRenewalPolicy.nextChargeAt, nextChargeAt)
  assert.equal(primaryMembershipRenewalPolicy.source, undefined)

  assert.equal(
    classifyBackupSubscriptionForFailback({
      status: "canceled",
      canceled_at: 1_700_000_000,
    }).terminal,
    true
  )
  assert.equal(
    classifyBackupSubscriptionForFailback({
      status: "incomplete_expired",
      canceled_at: null,
    }).terminal,
    true
  )
  assert.equal(
    classifyBackupSubscriptionForFailback({
      status: "active",
      canceled_at: null,
    }).terminal,
    false,
    "cancelable/live provider billing must block failback"
  )

  setTestEnv({
    ...validBackupEnv(),
    STRIPE_BACKUP_PAYMENT_METHOD_DOMAINS:
      "www.thecurrent.app, https://reformed.ie/booking",
    NEXTAUTH_URL: "https://www.thecurrent.app",
  })
  assert.deepEqual(
    resolveExpectedBackupWalletDomains("https://staging.thecurrent.app/reformed/book"),
    ["reformed.ie", "staging.thecurrent.app", "www.thecurrent.app"]
  )
  const walletSummary = summarizeStripeWalletDomains(
    ["reformed.ie", "www.thecurrent.app"],
    [
      {
        domain_name: "www.thecurrent.app",
        enabled: true,
        apple_pay: { status: "active" },
        google_pay: { status: "active" },
      },
    ]
  )
  assert.equal(walletSummary.ready, false)
  assert.deepEqual(walletSummary.missingDomains, ["reformed.ie"])
  assert.deepEqual(walletSummary.inactiveApplePayDomains, [])

  setTestEnv(validBackupEnv())

  const gbpBackupRoute = resolveStripePaymentRoute(restrictedMultiCurrencyStudio, {
    locationId: "loc_ni",
  })
  const eurBackupRoute = resolveStripePaymentRoute(restrictedMultiCurrencyStudio, {
    locationId: "loc_ie",
  })

  for (const route of [gbpBackupRoute, eurBackupRoute]) {
    assert.equal(route.processor, STRIPE_PROCESSOR_BACKUP)
    assert.equal(route.accountScopeId, "acct_backup123")
    assert.equal(route.connectedAccountId, null)
    assert.equal(route.publishableKey, "pk_test_backup")
    assert.equal(route.chargesEnabled, true)
    assert.doesNotThrow(() => assertStripePaymentRouteCanCharge(route))
  }
  assert.equal(gbpBackupRoute.currency, "gbp")
  assert.equal(eurBackupRoute.currency, "eur")
  assert.equal(
    getStripeRequestOptions({ connectedAccountId: gbpBackupRoute.connectedAccountId }),
    undefined,
    "standalone backup calls with no request options must omit the optional Stripe argument"
  )
  assert.deepEqual(
    getStripeRequestOptions(
      { connectedAccountId: gbpBackupRoute.connectedAccountId },
      { idempotencyKey: "backup-attempt" }
    ),
    { idempotencyKey: "backup-attempt" },
    "standalone backup calls must omit the Connect stripeAccount header"
  )

  const backupOnlyEnv: Partial<Record<EnvKey, string>> = validBackupEnv()
  delete backupOnlyEnv.STRIPE_SECRET_KEY
  delete backupOnlyEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  delete backupOnlyEnv.STRIPE_WEBHOOK_SECRET
  setTestEnv(backupOnlyEnv)
  const independentBackupRoute = resolveStripePaymentRoute(restrictedMultiCurrencyStudio, {
    locationId: "loc_ie",
  })
  assert.equal(independentBackupRoute.processor, STRIPE_PROCESSOR_BACKUP)
  assert.doesNotThrow(
    () => assertStripePaymentRouteCanCharge(independentBackupRoute),
    "the backup account must not depend on legacy primary credentials"
  )

  setTestEnv({
    STRIPE_SECRET_KEY: "sk_test_primary",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_primary",
    STRIPE_WEBHOOK_SECRET: "whsec_primary",
    STRIPE_BACKUP_ENABLED: "true",
    STRIPE_BACKUP_ACCOUNT_ID: "acct_backup123",
    STRIPE_BACKUP_SECRET_KEY: "sk_test_backup",
  })
  const incompleteConfig = getBackupStripeConfiguration()
  assert.equal(incompleteConfig.runtimeReady, true)
  assert.equal(incompleteConfig.chargeReady, false)
  assert.equal(incompleteConfig.webhookReady, false)
  assert.equal(isBackupStripeEnabledForStudio(restrictedMultiCurrencyStudio), false)
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_PRIMARY,
      activePrimaryMovedToBackup
    ),
    false,
    "an incomplete requested backup must not fall through to primary rebilling"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_BACKUP,
      activePrimaryMovedToBackup
    ),
    false,
    "an incomplete backup must not rebill on backup either"
  )
  const blockedBackupRoute = resolveStripePaymentRoute(restrictedMultiCurrencyStudio, {
    locationId: "loc_ie",
  })
  assert.equal(
    blockedBackupRoute.processor,
    STRIPE_PROCESSOR_BACKUP,
    "an incomplete requested backup must fail closed instead of silently charging primary"
  )
  assert.equal(blockedBackupRoute.chargesEnabled, false)
  assert.throws(
    () => assertStripePaymentRouteCanCharge(blockedBackupRoute),
    /selected but is not ready/
  )

  setTestEnv({
    ...validBackupEnv(),
    STRIPE_BACKUP_PUBLISHABLE_KEY: "pk_live_backup",
    STRIPE_BACKUP_SECRET_KEY: "sk_test_backup",
  })
  assert.equal(getBackupStripeConfiguration().chargeReady, false)
  assert.match(
    getBackupStripeConfiguration().chargeErrors.join(" "),
    /same mode/,
    "live and test backup credentials must not be mixed"
  )

  setTestEnv({
    ...validBackupEnv(),
    VERCEL_ENV: "production",
  })
  assert.equal(getBackupStripeConfiguration().chargeReady, false)
  assert.match(
    getBackupStripeConfiguration().chargeErrors.join(" "),
    /Production backup Stripe credentials must use live mode/,
    "a production deployment must not activate test-mode backup credentials"
  )

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
  assert.match(
    modelBlock(schema, "Studio"),
    /backupStripeEnabled\s+Boolean\s+@default\(false\)/,
    "new and existing studios should default to primary Stripe routing"
  )
  for (const modelName of ["Payment", "ClientStripeCustomer", "ClientBookingPlan", "VaultSubscriber"]) {
    assert.match(
      modelBlock(schema, modelName),
      /stripeProcessor\s+String\s+@default\("PRIMARY"\)/,
      `${modelName} should persist a processor pin with a primary legacy default`
    )
  }
  const paymentModel = modelBlock(schema, "Payment")
  for (const settlementField of [
    "backupSettlementBatchReference",
    "backupSettledAt",
    "backupSettlementPaidAmountMinor",
    "backupSettlementApprovedBy",
  ]) {
    assert.match(
      paymentModel,
      new RegExp(`${settlementField}\\s+`),
      `Payment should persist ${settlementField} as durable backup settlement evidence`
    )
  }
  for (const modelName of ["Payment", "ClientStripeCustomer", "ClientBookingPlan", "VaultSubscriber"]) {
    assert.doesNotMatch(
      modelBlock(schema, modelName),
      /@@index\(\[stripeProcessor(?:,|\])/,
      `${modelName} should not gain a broad processor-only rollout index`
    )
  }

  const sql = readFileSync(join(root, "prisma/sql/add_backup_stripe_processor.sql"), "utf8")
  for (const tableName of ["Payment", "ClientStripeCustomer", "ClientBookingPlan", "VaultSubscriber"]) {
    assert.match(sql, new RegExp(`ALTER TABLE "${tableName}"[\\s\\S]*?"stripeProcessor" TEXT NOT NULL DEFAULT 'PRIMARY'`))
    assert.match(sql, new RegExp(`${tableName}_stripeProcessor_check`))
  }
  assert.match(sql, /CHECK \("stripeProcessor" IN \('PRIMARY', 'BACKUP'\)\)/)
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/)
  assert.ok(
    (sql.match(/NOT VALID/g) || []).length >= 5,
    "processor and settlement checks should avoid rollout-time validation scans"
  )
  assert.doesNotMatch(sql, /CREATE\s+(?:UNIQUE\s+)?INDEX/i)
  for (const settlementColumn of [
    "backupSettlementBatchReference",
    "backupSettledAt",
    "backupSettlementPaidAmountMinor",
    "backupSettlementApprovedBy",
  ]) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS "${settlementColumn}"`))
  }
  assert.match(sql, /Payment_backupSettlement_fields_check/)

  const toggleSql = readFileSync(
    join(root, "prisma/sql/add_studio_backup_stripe_toggle.sql"),
    "utf8"
  )
  assert.match(toggleSql, /ADD COLUMN IF NOT EXISTS "backupStripeEnabled" BOOLEAN NOT NULL DEFAULT false/)
  assert.doesNotMatch(toggleSql, /UPDATE\s+"Studio"[\s\S]*backupStripeEnabled/i)

  const processorSource = readFileSync(join(root, "src/lib/stripe-payment-processor.ts"), "utf8")
  assert.match(processorSource, /process\.env\.STRIPE_BACKUP_ENABLED === "true"/)
  assert.match(processorSource, /studio\.backupStripeEnabled === true/)
  assert.doesNotMatch(processorSource, /STRIPE_BACKUP_STUDIOS|STRIPE_BACKUP_EXPIRES_AT/)
  assert.match(processorSource, /accountScopeId: backup\.accountId \|\| null/)
  assert.match(processorSource, /connectedAccountId: null/)
  assert.match(processorSource, /chargesEnabled: backup\.chargeReady/)
  assert.match(
    processorSource,
    /Emergency backup Stripe is selected but is not ready to take payments/,
    "an incomplete emergency route must fail closed"
  )
  assert.match(processorSource, /runtime\.connectedAccountId[\s\S]*stripeAccount: runtime\.connectedAccountId/)
  assert.match(processorSource, /getBackupStripe\(\)\.accounts\.retrieve\(\)/)
  assert.match(processorSource, /assertBackupStripeAccountOwnership\(account, backup\.accountId\)/)

  const savedCardChargeRoute = readFileSync(
    join(
      root,
      "src/app/api/booking/[subdomain]/charge-saved-card/route.ts"
    ),
    "utf8"
  )
  assert.match(
    savedCardChargeRoute,
    /await verifyStripeProcessorCanCharge\([\s\S]*payment\.stripeProcessor,[\s\S]*accountScopeId[\s\S]*const runtime = getStripeRuntime/,
    "saved-card confirmation must verify the exact processor before provider access"
  )
  const vaultResumeRoute = readFileSync(
    join(
      root,
      "src/app/api/booking/[subdomain]/renew-subscription/route.ts"
    ),
    "utf8"
  )
  assert.match(
    vaultResumeRoute,
    /currentProcessor === STRIPE_PROCESSOR_BACKUP[\s\S]*PLATFORM_ACCOUNT_READ_ONLY[\s\S]*const runtime = getStripeRuntime/,
    "subscription resume must reject the platform backup before provider access"
  )

  const bookingPlanSource = readFileSync(
    join(root, "src/lib/client-booking-plans.ts"),
    "utf8"
  )
  const membershipWorker = bookingPlanSource.slice(
    bookingPlanSource.indexOf("export async function processDueClientMembershipRebilling"),
    bookingPlanSource.indexOf("async function scheduleProviderBookingPlanCancellation")
  )
  const backupToggleGuard = membershipWorker.indexOf(
    "isBackupStripeRequestedForStudio(currentStudioRouting)"
  )
  const dueEvaluation = membershipWorker.indexOf("isMembershipRebillingDue")
  const planClaim = membershipWorker.indexOf("const claim =")
  assert.ok(
    backupToggleGuard >= 0 &&
      dueEvaluation > backupToggleGuard &&
      planClaim > dueEvaluation,
    "backup mode must skip PRIMARY memberships before due-state checks or claim/retry writes"
  )
  assert.match(
    membershipWorker,
    /isBackupStripeMasterEnabled\(\)[\s\S]*studio: \{ backupStripeEnabled: false \}/,
    "the membership claim must atomically reject a newly enabled backup toggle"
  )
  const providerBoundaryRead = membershipWorker.indexOf(
    "const providerBoundaryStudioRouting = await db.studio.findUnique"
  )
  const providerVerification = membershipWorker.indexOf(
    "await verifyStripeProcessorCanCharge",
    providerBoundaryRead
  )
  assert.ok(
    providerBoundaryRead > planClaim && providerVerification > providerBoundaryRead,
    "the current HQ backup toggle must be re-read immediately before provider access"
  )
  assert.match(
    membershipWorker,
    /providerBoundaryStudioRouting[\s\S]*status: plan\.status[\s\S]*Membership renewal paused while backup Stripe is active/,
    "a backup race must release the claim without advancing membership retry state"
  )

  const providerMembershipSource = readFileSync(
    join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
    "utf8"
  )
  const providerMembershipCandidate = providerMembershipSource.slice(
    providerMembershipSource.indexOf("async function runCandidate"),
    providerMembershipSource.indexOf("for (const candidate of recoveryCandidates)")
  )
  assert.ok(
    providerMembershipCandidate.indexOf(
      "isBackupStripeRequestedForStudio(input.studio)"
    ) >= 0 &&
      providerMembershipCandidate.indexOf(
        "isBackupStripeRequestedForStudio(input.studio)"
      ) < providerMembershipCandidate.indexOf(
        "claimProviderNeutralMembershipBillingAttempt"
      ),
    "provider-neutral memberships must pause before a billing claim while emergency backup is active"
  )

  const providerPackSource = readFileSync(
    join(root, "src/lib/payments/provider-pack-recurring-billing-service.ts"),
    "utf8"
  )
  const providerPackClaim = providerPackSource.slice(
    providerPackSource.indexOf("async function claimProviderNeutralPackRefill"),
    providerPackSource.indexOf("async function verifyProviderPackZeroCreditOperationClaim")
  )
  assert.ok(
    providerPackClaim.indexOf(
      "isBackupStripeRequestedForStudio(plan.studio)"
    ) >= 0 &&
      providerPackClaim.indexOf(
        "isBackupStripeRequestedForStudio(plan.studio)"
      ) < providerPackClaim.indexOf("const agreement ="),
    "provider-neutral pack renewal must pause before selecting billing authority while emergency backup is active"
  )

  const customerSource = readFileSync(join(root, "src/lib/stripe-customers.ts"), "utf8")
  assert.match(customerSource, /stripeConnectedAccountId: stripeAccountScopeId/)
  assert.match(customerSource, /stripeProcessor: runtime\.processor/)
  assert.match(customerSource, /getStripeRequestOptions\(runtime\)/)

  const cardSource = readFileSync(join(root, "src/lib/stripe-card-on-file.ts"), "utf8")
  assert.match(cardSource, /resolveCustomerCardOnFileForRuntime/)
  assert.match(cardSource, /getStripeRequestOptions\(runtime\)/)

  const paymentCreationRoutes = [
    "src/app/api/booking/[subdomain]/checkout/route.ts",
    "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
    "src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts",
    "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts",
    "src/app/api/booking/[subdomain]/store/checkout/route.ts",
  ]
  for (const routePath of paymentCreationRoutes) {
    const routeSource = readFileSync(join(root, routePath), "utf8")
    assert.match(routeSource, /resolveStripePaymentRoute\(/, `${routePath} should resolve the active processor`)
    assert.match(routeSource, /backupStripeEnabled: true/)
    assert.match(routeSource, /await verifyStripePaymentRouteCanCharge\(paymentRoute\)/)
    assert.match(
      routeSource,
      /stripeConnectedAccountId: paymentRoute\.accountScopeId/,
      `${routePath} should persist the owning Stripe account scope`
    )
    assert.match(
      routeSource,
      /stripeProcessor: paymentRoute\.processor/,
      `${routePath} should persist the resolved processor`
    )
    assert.match(
      routeSource,
      /getStripeRequestOptions\(runtime(?:,|\))/,
      `${routePath} should omit Connect options for standalone backup calls`
    )
  }

  const staffPaymentCreationPaths = [
    "src/app/api/mobile/payments/route.ts",
    "src/app/api/studio/stripe/charge/route.ts",
    "src/app/api/studio/clients/[clientId]/store-purchases/route.ts",
    "src/lib/staff-class-booking.ts",
  ]
  for (const sourcePath of staffPaymentCreationPaths) {
    const source = readFileSync(join(root, sourcePath), "utf8")
    assert.match(source, /resolveStripePaymentRoute\(/, `${sourcePath} should select primary or backup`)
    assert.match(source, /backupStripeEnabled: true/)
    assert.match(source, /await verifyStripePaymentRouteCanCharge\(paymentRoute\)/)
    assert.match(source, /getStripeRuntimeForRoute\(paymentRoute\)/)
    assert.match(source, /stripeProcessor: paymentRoute\.processor/)
    assert.match(source, /getStripeRequestOptions\(runtime(?:,|\))/)
    assert.match(source, /idempotencyKey:/, `${sourcePath} should protect immediate server charges`)
  }

  const paymentConfirmationRoutes = [
    "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
    "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
    "src/app/api/booking/[subdomain]/confirm-subscription/route.ts",
  ]
  for (const routePath of paymentConfirmationRoutes) {
    const routeSource = readFileSync(join(root, routePath), "utf8")
    assert.match(
      routeSource,
      /getStripeRuntime\(payment\.stripeProcessor, accountScopeId\)/,
      `${routePath} should use the payment's pinned processor`
    )
    assert.match(routeSource, /getStripeRequestOptions\(runtime\)/)
    assert.match(
      routeSource,
      /(?:stripeProcessor|processor): runtime\.processor/,
      `${routePath} should pass the pinned processor into its settlement path`
    )
  }
  const creditSettlementSource = readFileSync(
    join(root, "src/lib/credit-purchase-settlement.ts"),
    "utf8"
  )
  assert.match(
    creditSettlementSource,
    /stripeProcessor: input\.processor/,
    "shared credit settlement should persist the pinned processor"
  )

  const mobileBookingSource = readFileSync(
    join(root, "src/app/api/mobile/schedule/book/route.ts"),
    "utf8"
  )
  assert.match(mobileBookingSource, /resolveStripePaymentRoute\(/)
  assert.match(mobileBookingSource, /backupStripeEnabled: true/)
  assert.match(mobileBookingSource, /await verifyStripeProcessorCanCharge\(selection\.stripeProcessor, selection\.paymentAccountId\)/)
  assert.match(mobileBookingSource, /stripeProcessor: paymentRoute\?\.processor \|\|/)
  assert.match(
    mobileBookingSource,
    /if \(genericRouteConfigured\)[\s\S]*createMobileProviderCheckout/,
    "mobile booking should use legacy Stripe only when no provider-neutral route exists"
  )
  assert.match(mobileBookingSource, /getStripeRuntime\(selection\.stripeProcessor, selection\.paymentAccountId\)/)
  assert.match(mobileBookingSource, /stripeProcessor: selection\.stripeProcessor/)
  assert.match(mobileBookingSource, /idempotencyKey: `mobile-card-booking:/)

  for (const clientPath of [
    "src/app/(booking)/[subdomain]/book/page.tsx",
    "src/app/(booking)/[subdomain]/embed/page.tsx",
    "src/app/(booking)/[subdomain]/account/page.tsx",
  ]) {
    const clientSource = readFileSync(join(root, clientPath), "utf8")
    assert.match(clientSource, /publishableKey/)
    assert.match(
      clientSource,
      /connectedAccountId \? \{ stripeAccount: connectedAccountId \} : undefined/,
      `${clientPath} should omit the Connect client option for direct backup payments`
    )
    assert.match(clientSource, /clientSecret && stripePublishableKey/)
  }

  const membershipSource = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
  const renewalPolicySource = readFileSync(
    join(root, "src/lib/payment-backed-plan-renewal-policy.ts"),
    "utf8"
  )
  assert.ok(
    (membershipSource.match(/backupStripeEnabled: true/g) || []).length >= 2,
    "membership and pack rebilling should load the HQ backup Stripe toggle"
  )
  assert.ok(
    (membershipSource.match(/resolvePaymentBackedPlanRenewalPolicy\(\{/g) || []).length >= 2,
    "pack and membership synchronization should apply the pinned processor renewal policy"
  )
  assert.match(renewalPolicySource, /const isEmergencyBackup = stripeProcessor === STRIPE_PROCESSOR_BACKUP/)
  assert.match(renewalPolicySource, /autoRenew: !isEmergencyBackup/)
  assert.match(renewalPolicySource, /nextChargeAt: isEmergencyBackup \? null : input\.nextChargeAt/)
  assert.match(renewalPolicySource, /BACKUP_ONE_TIME_PLAN_SOURCE = "backup_stripe_one_time"/)
  assert.ok(
    (membershipSource.match(/renewalPolicy\.isEmergencyBackup && existing\?\.stripeSubscriptionId/g) || [])
      .length >= 2,
    "backup plan synchronization must fail closed instead of clearing provider billing identity"
  )
  assert.ok(
    (membershipSource.match(/status: renewalPolicy\.status/g) || []).length >= 2 &&
      (membershipSource.match(/autoRenew: renewalPolicy\.autoRenew/g) || []).length >= 2 &&
      (membershipSource.match(/nextChargeAt: renewalPolicy\.nextChargeAt/g) || []).length >= 2,
    "both payment-backed plan types should persist the non-renewing backup policy"
  )
  assert.match(
    membershipSource,
    /processor === STRIPE_PROCESSOR_BACKUP[\s\S]*"stripeProcessor" = \$\{STRIPE_PROCESSOR_BACKUP\}/,
    "backup-funded plans must not overwrite primary-funded plan identity"
  )
  assert.match(
    membershipSource,
    /"stripeProcessor" = \$\{STRIPE_PROCESSOR_PRIMARY\} OR "stripeProcessor" IS NULL/,
    "primary plan identity should retain compatibility with legacy primary rows"
  )
  assert.match(membershipSource, /getStripeRuntime\(stripeProcessor, plan\.stripeConnectedAccountId\)/)
  assert.match(membershipSource, /getStripeRequestOptions\(runtime/)
  assert.match(
    membershipSource,
    /idempotencyKey: renewalClaim\.stripeIdempotencyKey/,
    "legacy pack refills should use the deterministic plan-and-cycle claim key"
  )

  const packRenewalStart = membershipSource.indexOf(
    "async function claimLegacyStripePackRenewal"
  )
  const membershipRebillingStart = membershipSource.indexOf(
    "export async function processDueClientMembershipRebilling"
  )
  assert.ok(packRenewalStart >= 0 && membershipRebillingStart > packRenewalStart)
  const packRenewalSource = membershipSource.slice(packRenewalStart, membershipRebillingStart)
  const packBackupGuard = packRenewalSource.indexOf(
    "if (stripeProcessor === STRIPE_PROCESSOR_BACKUP)"
  )
  assert.ok(packBackupGuard >= 0)
  assert.ok(
    packBackupGuard < packRenewalSource.indexOf("getClientCreditBalance"),
    "legacy backup packs must stop before balance reads or payment side effects"
  )

  const membershipRebillingSource = membershipSource.slice(membershipRebillingStart)
  const membershipBackupGuard = membershipRebillingSource.indexOf(
    "if (stripeProcessor === STRIPE_PROCESSOR_BACKUP)"
  )
  assert.ok(membershipBackupGuard >= 0)
  assert.ok(
    membershipBackupGuard < membershipRebillingSource.indexOf("isMembershipRebillingDue"),
    "legacy backup memberships must stop before due evaluation"
  )
  assert.ok(
    membershipBackupGuard < membershipRebillingSource.indexOf("const claim ="),
    "legacy backup memberships must stop before claim and retry mutations"
  )

  for (const refundPath of [
    "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts",
    "src/app/api/mobile/schedule/cancel/route.ts",
    "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
    "src/app/api/mobile/schedule/confirm-payment/route.ts",
  ]) {
    const refundSource = readFileSync(join(root, refundPath), "utf8")
    assert.match(
      refundSource,
      /(?:idempotencyKey: `[^`]*refund:|requestPaymentRefund\(|reservePaymentRefundAttempt\()/,
      `${refundPath} should make automatic refund retries idempotent`
    )
  }

  const webhookSource = readFileSync(join(root, "src/app/api/webhooks/stripe/route.ts"), "utf8")
  assert.match(
    webhookSource,
    /process\.env\.STRIPE_WEBHOOK_SECRET[\s\S]*processor: STRIPE_PROCESSOR_PRIMARY/,
    "the shared webhook route should consider the primary signing secret"
  )
  assert.match(
    webhookSource,
    /process\.env\.STRIPE_CONNECT_WEBHOOK_SECRET[\s\S]*processor: STRIPE_PROCESSOR_PRIMARY/,
    "the shared webhook route should also consider the Connect signing secret"
  )
  assert.match(
    webhookSource,
    /backup\.webhookReady && primaryWebhookSecrets\.includes\(backup\.webhookSecret\)[\s\S]*Stripe webhook configuration is invalid/,
    "a signing secret shared by primary and backup processors must fail closed"
  )
  assert.match(
    webhookSource,
    /backup\.webhookReady[\s\S]*processor: STRIPE_PROCESSOR_BACKUP[\s\S]*secret: backup\.webhookSecret/,
    "the shared webhook route should independently consider the backup signing secret"
  )
  assert.match(
    webhookSource,
    /for \(const candidate of candidates\)[\s\S]*candidate\.stripe\.webhooks\.constructEvent\(body, signature, candidate\.secret\)[\s\S]*processor: candidate\.processor/,
    "successful signature verification should determine the webhook processor"
  )
  assert.match(
    webhookSource,
    /if \(!verified\)[\s\S]*Invalid signature/,
    "events that match neither processor secret should be rejected"
  )
  assert.match(
    webhookSource,
    /verified\.processor === STRIPE_PROCESSOR_BACKUP[\s\S]*\? backup\.accountId[\s\S]*: event\.account \|\| null/,
    "direct-account backup events should synthesize the standalone account scope"
  )
  assert.match(
    webhookSource,
    /processor: verified\.processor,[\s\S]*accountScopeId,[\s\S]*runtime: getStripeRuntime\(verified\.processor, accountScopeId\)/,
    "the verified processor and account scope should form one immutable webhook context"
  )
  assert.match(
    webhookSource,
    /const expectedLivemode = String\(process\.env\.STRIPE_SECRET_KEY \|\| ""\)\.startsWith\("sk_live_"\)[\s\S]*expectedLivemode,/,
    "primary webhook verification should derive the expected event mode from its API secret"
  )
  assert.match(
    webhookSource,
    /expectedLivemode: backup\.secretKey\.startsWith\("sk_live_"\)/,
    "backup webhook verification should derive the expected event mode from its API secret"
  )
  assert.match(
    webhookSource,
    /event\.livemode !== candidate\.expectedLivemode[\s\S]*Webhook event mode mismatch/,
    "a signature-valid event from the wrong live or test mode must be rejected"
  )
  assert.match(
    webhookSource,
    /function webhookAccountScopeMatches[\s\S]*context\.processor === STRIPE_PROCESSOR_PRIMARY[\s\S]*persistedAccountScopeId === context\.accountScopeId/,
    "only legacy primary rows may omit an account scope; scoped rows must match the verified event account"
  )
  assert.ok(
    (webhookSource.match(/guardWebhookAccountScope\(/g) || []).length >= 9,
    "payment, checkout, refund, subscription, and invoice webhook handlers should enforce account scope"
  )
  assert.match(webhookSource, /handlePaymentSucceeded\(paymentIntent, webhookContext\)/)
  assert.match(webhookSource, /handleRefundLifecycle\(refund, event, webhookContext\)/)
  assert.match(webhookSource, /handleChargeRefunded\(charge, event, webhookContext\)/)
  assert.match(webhookSource, /handleInvoicePaymentSucceeded\(invoice, webhookContext\)/)

  for (const lookupPattern of [
    /where: \{ stripeCheckoutSessionId: session\.id, stripeProcessor: context\.processor \}/,
    /where: \{ stripePaymentIntentId: paymentIntent\.id, stripeProcessor: context\.processor \}/,
    /where: \{ stripeSubscriptionId, stripeProcessor: context\.processor \}/,
  ]) {
    assert.match(
      webhookSource,
      lookupPattern,
      "Stripe webhook object lookups should respect the persisted processor namespace"
    )
  }
  const refundServiceSource = readFileSync(
    join(root, "src/lib/payment-refund-service.ts"),
    "utf8"
  )
  assert.match(
    refundServiceSource,
    /findStrictlyScopedPayment[\s\S]*stripeProcessor: input\.processor[\s\S]*stripePaymentIntentId[\s\S]*stripeChargeId/,
    "refund webhook lookup should stay processor-scoped while supporting charge or PaymentIntent reconciliation"
  )
  assert.match(
    webhookSource,
    /stripeConnectedAccountId:\s*(?:currentPayment|payment)\.stripeConnectedAccountId \|\| context\.accountScopeId/,
    "webhooks should preserve an existing owning-account pin before using the verified event scope"
  )
  assert.ok(
    (webhookSource.match(/stripeProcessor: context\.processor/g) || []).length >= 8,
    "webhook-created and webhook-updated records should retain the verified processor pin"
  )
  assert.ok(
    (webhookSource.match(/payment\.stripeProcessor !== context\.processor/g) || []).length >= 3,
    "store webhooks selected by metadata should reject a payment pinned to the other processor"
  )
  assert.match(
    webhookSource,
    /context\.runtime\.stripe\.paymentIntents\.retrieve[\s\S]*getStripeRequestOptions\(context\.runtime\)/,
    "backup webhook follow-up API calls should use the standalone runtime without a Connect header"
  )
  assert.match(
    webhookSource,
    /lockClassSession\(tx, classSessionId\)[\s\S]*paymentBookings[\s\S]*PAYMENT_REPLAY/,
    "parallel webhook deliveries should recheck fulfilled payment bookings inside the class lock"
  )
  assert.match(
    webhookSource,
    /handleAccountUpdate\(account, webhookContext\)/,
    "account updates should receive the verified processor and account scope"
  )
  assert.match(
    webhookSource,
    /context\.processor !== STRIPE_PROCESSOR_PRIMARY[\s\S]*Ignoring standalone backup account\.updated event/,
    "standalone backup account events must not mutate connected-account studio state"
  )

  const envExample = readFileSync(join(root, ".env.example"), "utf8")
  for (const envName of [
    "STRIPE_BACKUP_ENABLED",
    "STRIPE_BACKUP_ACCOUNT_ID",
    "STRIPE_BACKUP_SECRET_KEY",
    "STRIPE_BACKUP_PUBLISHABLE_KEY",
    "STRIPE_BACKUP_WEBHOOK_SECRET",
  ]) {
    assert.match(envExample, new RegExp(`^${envName}=`, "m"), `.env.example should document ${envName}`)
  }
  assert.doesNotMatch(
    envExample,
    /STRIPE_BACKUP_APPROVAL_REFERENCE|STRIPE_BACKUP_STUDIOS|STRIPE_BACKUP_EXPIRES_AT/
  )
  assert.match(envExample, /^STRIPE_BACKUP_ENABLED="false"$/m)

  const verifier = readFileSync(join(root, "scripts/verify-sql-rls-readiness.ts"), "utf8")
  assert.match(verifier, /prisma\/sql\/add_backup_stripe_processor\.sql/)
  assert.match(verifier, /prisma\/sql\/add_studio_backup_stripe_toggle\.sql/)
  assert.match(verifier, /kind: "column", table: "Studio", column: "backupStripeEnabled"/)
  for (const settlementColumn of [
    "backupSettlementBatchReference",
    "backupSettledAt",
    "backupSettlementPaidAmountMinor",
    "backupSettlementApprovedBy",
  ]) {
    assert.match(
      verifier,
      new RegExp(`kind: "column", table: "Payment", column: "${settlementColumn}"`),
      `SQL readiness should probe Payment.${settlementColumn}`
    )
  }
  assert.doesNotMatch(
    verifier,
    /(?:Payment|ClientBookingPlan|VaultSubscriber)_stripeProcessor_idx|ClientStripeCustomer_stripeProcessor_stripeConnectedAccountId_idx/
  )
  const rolloutChecklist = readFileSync(join(root, "docs/sql-rollout-checklist.md"), "utf8")
  assert.match(rolloutChecklist, /add_backup_stripe_processor\.sql/)
  assert.match(rolloutChecklist, /add_studio_backup_stripe_toggle\.sql/)
  const runbook = readFileSync(join(root, "docs/backup-stripe-processor-runbook.md"), "utf8")
  assert.match(runbook, /STRIPE_BACKUP_ENABLED=false/)
  assert.doesNotMatch(
    runbook,
    /STRIPE_BACKUP_APPROVAL_REFERENCE|STRIPE_BACKUP_STUDIOS|STRIPE_BACKUP_EXPIRES_AT/
  )
  assert.match(runbook, /Emergency backup Stripe/)
  assert.match(runbook, /GBP and EUR/)
  assert.match(runbook, /\/api\/webhooks\/stripe/)
  assert.match(runbook, /Successful backup-secret verification selects `BACKUP`/)
  assert.match(runbook, /direct-account webhook events have no Connect `event\.account` value/)
  assert.match(runbook, /"backupSettlementBatchReference" IS NULL/)
  assert.match(runbook, /backup_settlement_batch_input/)
  assert.match(runbook, /GET DIAGNOSTICS marked_count = ROW_COUNT/)
  assert.match(runbook, /Expire every open Checkout Session/)
  assert.match(runbook, /Re-run the drain query until it returns zero rows/)
  assert.match(runbook, /Single-backup credential limitation/)

  const hqToggleRoute = readFileSync(
    join(root, "src/app/api/hq/studios/[studioId]/backup-stripe/route.ts"),
    "utf8"
  )
  assert.match(hqToggleRoute, /session\.user\.role !== "HQ_ADMIN"/)
  assert.match(hqToggleRoute, /typeof \(body as \{ enabled\?: unknown \}\)\.enabled !== "boolean"/)
  assert.match(hqToggleRoute, /verifyStripeProcessorCanCharge\(STRIPE_PROCESSOR_BACKUP, configuration\.accountId\)/)
  assert.match(hqToggleRoute, /async function verifyConfiguredBackupAccount/)
  assert.match(hqToggleRoute, /const verification = await verifyConfiguredBackupAccount\(\)/)
  assert.match(hqToggleRoute, /data: \{ backupStripeEnabled: enabled \}/)
  assert.match(hqToggleRoute, /if \(enabled\)[\s\S]*isBackupStripeMasterEnabled/)
  assert.match(
    hqToggleRoute,
    /"stripeProcessor" = \$\{STRIPE_PROCESSOR_BACKUP\}[\s\S]*"stripeSubscriptionId" IS NOT NULL[\s\S]*FOR UPDATE/,
    "HQ disable should lock and detect provider-managed backup billing"
  )
  const providerBillingGuard = hqToggleRoute.indexOf(
    'kind: "PROVIDER_BILLING_BLOCKED" as const'
  )
  const studioToggleWrite = hqToggleRoute.indexOf("const updatedStudio = await tx.studio.update")
  const backupPlanRetirement = hqToggleRoute.indexOf(
    "const endingMemberships = await tx.clientBookingPlan.updateMany"
  )
  assert.ok(providerBillingGuard >= 0)
  assert.ok(
    providerBillingGuard < studioToggleWrite && studioToggleWrite < backupPlanRetirement,
    "provider billing must block the atomic toggle before any backup plan is retired"
  )
  assert.match(hqToggleRoute, /transition\.kind === "PROVIDER_BILLING_BLOCKED"/)
  assert.match(hqToggleRoute, /providerManagedBackupPlans: transition\.providerManagedBackupPlans/)
  assert.match(hqToggleRoute, /\{ status: 409 \}/)
  assert.match(
    hqToggleRoute,
    /status: "ending"[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
    "safe HQ disable should end active backup memberships without canceling paid entitlement"
  )
  assert.doesNotMatch(
    hqToggleRoute,
    /cancelledAt: new Date\(\)/,
    "failback must not make a paid backup period disappear immediately"
  )
  assert.match(
    hqToggleRoute,
    /without changing paid credits/,
    "failback must preserve paid backup credits while disabling renewal"
  )
  assert.match(
    hqToggleRoute,
    /subscriptions\.retrieve\([\s\S]*classifyBackupSubscriptionForFailback/,
    "HQ failback must retrieve provider state and allow only terminal subscriptions"
  )
  assert.match(hqToggleRoute, /verifyConfiguredWalletDomains/)
  assert.match(hqToggleRoute, /paymentMethodDomains\.list/)

  const hqStudioPage = readFileSync(
    join(root, "src/app/(dashboard)/hq/studios/[studioId]/page.tsx"),
    "utf8"
  )
  assert.match(hqStudioPage, /Emergency backup Stripe/)
  assert.match(hqStudioPage, /\/api\/hq\/studios\/\$\{studioId\}\/backup-stripe/)
  assert.match(hqStudioPage, /window\.confirm/)
  assert.doesNotMatch(hqToggleRoute, /STRIPE_BACKUP_SECRET_KEY|STRIPE_BACKUP_WEBHOOK_SECRET/)

  console.log("Backup Stripe processor logic passed")
} finally {
  for (const key of ENV_KEYS) {
    const original = originalEnv.get(key)
    if (original === undefined) delete process.env[key]
    else process.env[key] = original
  }
}
