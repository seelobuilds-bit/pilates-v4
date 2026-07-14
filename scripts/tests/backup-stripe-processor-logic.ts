import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertBackupStripeAccountOwnership,
  assertStripePaymentRouteCanCharge,
  getBackupStripeConfiguration,
  getStripeRequestOptions,
  getStripeRuntime,
  isBackupStripeEnabledForStudio,
  isStripeProcessorChargeEnabledForStudio,
  resolveStripePaymentRoute,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "../../src/lib/stripe-payment-processor"
import {
  resolveStorePaymentRoute,
  type StorePaymentRoutingStudio,
} from "../../src/lib/store-payment-routing"

const root = process.cwd()
const ENV_KEYS = [
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "VERCEL_ENV",
  "STRIPE_BACKUP_ENABLED",
  "STRIPE_EMERGENCY_FALLBACK_ENABLED",
  "STRIPE_BACKUP_ACCOUNT_ID",
  "STRIPE_BACKUP_SECRET_KEY",
  "STRIPE_BACKUP_PUBLISHABLE_KEY",
  "STRIPE_BACKUP_WEBHOOK_SECRET",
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
    STRIPE_EMERGENCY_FALLBACK_ENABLED: "true",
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

async function main() {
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
  assert.equal(disabledRoute.processor, STRIPE_PROCESSOR_BACKUP)
  assert.equal(disabledRoute.accountScopeId, "acct_backup123")
  assert.equal(disabledRoute.connectedAccountId, null)
  assert.equal(disabledRoute.publishableKey, "pk_test_backup")
  assert.equal(disabledRoute.currency, "gbp")
  assert.equal(disabledRoute.chargesEnabled, false)
  assert.throws(
    () => assertStripePaymentRouteCanCharge(disabledRoute),
    /STRIPE_BACKUP_ENABLED is off/,
    "a selected emergency studio must not fall through to primary when the master gate closes"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_PRIMARY,
      { ...activePrimaryStudio, backupStripeEnabled: true }
    ),
    false,
    "a selected emergency studio must keep primary rebilling paused when the master gate closes"
  )

  const historicalBackupRuntime = getStripeRuntime(
    STRIPE_PROCESSOR_BACKUP,
    "acct_backup123"
  )
  assert.equal(historicalBackupRuntime.processor, STRIPE_PROCESSOR_BACKUP)
  assert.equal(historicalBackupRuntime.accountScopeId, "acct_backup123")
  assert.equal(
    historicalBackupRuntime.connectedAccountId,
    null,
    "provider-pinned historical backup objects must remain operable after the new-charge gate closes"
  )

  setTestEnv({
    ...validBackupEnv(),
    STRIPE_EMERGENCY_FALLBACK_ENABLED: "false",
  })
  const disarmedEmergencyRoute = resolveStripePaymentRoute(
    { ...activePrimaryStudio, backupStripeEnabled: true },
    { locationId: "loc_ni" }
  )
  assert.equal(disarmedEmergencyRoute.processor, STRIPE_PROCESSOR_BACKUP)
  assert.equal(disarmedEmergencyRoute.chargesEnabled, false)
  assert.throws(
    () => assertStripePaymentRouteCanCharge(disarmedEmergencyRoute),
    /STRIPE_EMERGENCY_FALLBACK_ENABLED is off/
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_PRIMARY,
      { ...activePrimaryStudio, backupStripeEnabled: true }
    ),
    false,
    "a selected emergency studio must keep primary rebilling paused when the emergency gate closes"
  )
  assert.equal(
    isStripeProcessorChargeEnabledForStudio(
      STRIPE_PROCESSOR_BACKUP,
      { ...activePrimaryStudio, backupStripeEnabled: true }
    ),
    false,
    "backup rebilling must also pause when the emergency gate closes"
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
  assert.equal(isBackupStripeEnabledForStudio(restrictedMultiCurrencyStudio), true)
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
    true,
    "backup-pinned plans may charge only while the backup route is ready"
  )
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
  const storeBackupRoute = await resolveStorePaymentRoute({
    ...restrictedMultiCurrencyStudio,
    paymentProvider: "STRIPE",
    country: "IE",
    paymentAccounts: [],
  } as StorePaymentRoutingStudio, { locationId: "loc_ni" })
  assert.equal(storeBackupRoute.provider, "STRIPE")
  assert.equal(storeBackupRoute.stripeRoute?.processor, STRIPE_PROCESSOR_BACKUP)
  assert.equal(storeBackupRoute.summary.accountScopeId, "acct_backup123")
  assert.equal(storeBackupRoute.summary.currency, "gbp")
  assert.equal(storeBackupRoute.summary.requestedLocationId, "loc_ni")
  assert.equal(
    storeBackupRoute.summary.routedLocationId,
    null,
    "the standalone backup account is global even when the sale retains its requested location"
  )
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
    "backup charging should not depend on primary Stripe credentials"
  )

  setTestEnv({
    STRIPE_SECRET_KEY: "sk_test_primary",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_primary",
    STRIPE_WEBHOOK_SECRET: "whsec_primary",
    STRIPE_BACKUP_ENABLED: "true",
    STRIPE_EMERGENCY_FALLBACK_ENABLED: "true",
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
    /Backup Stripe is enabled but incomplete/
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
  assert.match(processorSource, /isStripeEmergencyFallbackEnabled\(\)/)
  assert.match(processorSource, /studio\.backupStripeEnabled === true/)
  assert.match(
    processorSource,
    /if \(isBackupSelectedForStudio\(studio\)\)[\s\S]*processor: STRIPE_PROCESSOR_BACKUP/,
    "the persisted studio selection must choose backup independently of both global gates"
  )
  assert.match(
    processorSource,
    /if \(isBackupSelectedForStudio\(studio\)\) return false/,
    "primary rebilling must stay paused for a selected emergency studio"
  )
  assert.doesNotMatch(processorSource, /STRIPE_BACKUP_STUDIOS|STRIPE_BACKUP_EXPIRES_AT/)
  assert.match(processorSource, /accountScopeId: backup\.accountId \|\| null/)
  assert.match(processorSource, /connectedAccountId: null/)
  assert.match(processorSource, /runtime\.connectedAccountId[\s\S]*stripeAccount: runtime\.connectedAccountId/)
  assert.match(processorSource, /getBackupStripe\(\)\.accounts\.retrieve\(\)/)
  assert.match(processorSource, /assertBackupStripeAccountOwnership\(account, backup\.accountId\)/)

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
    assert.match(
      routeSource,
      /await verifyStripePaymentRouteCanCharge\((?:paymentRoute|stripePaymentRoute)\)/
    )
    assert.match(
      routeSource,
      /stripeConnectedAccountId: (?:paymentRoute|stripePaymentRoute)\??\.accountScopeId/,
      `${routePath} should persist the owning Stripe account scope`
    )
    assert.match(
      routeSource,
      /stripeProcessor: (?:paymentRoute|stripePaymentRoute)\??\.processor/,
      `${routePath} should persist the resolved processor`
    )
    assert.match(
      routeSource,
      /getStripeRequestOptions\(runtime\)/,
      `${routePath} should omit Connect options for standalone backup calls`
    )
  }

  const staffPaymentCreationPaths = [
    "src/app/api/mobile/payments/route.ts",
    "src/app/api/studio/stripe/charge/route.ts",
    "src/app/api/studio/clients/[clientId]/store-purchases/route.ts",
    "src/lib/staff-class-booking.ts",
  ]
  const storePaymentRoutingSource = readFileSync(
    join(root, "src/lib/store-payment-routing.ts"),
    "utf8"
  )
  for (const sourcePath of staffPaymentCreationPaths) {
    const source = readFileSync(join(root, sourcePath), "utf8")
    const routingSource = sourcePath.includes("/store-purchases/")
      ? `${source}\n${storePaymentRoutingSource}`
      : source
    assert.match(
      routingSource,
      /resolveStripePaymentRoute\(/,
      `${sourcePath} should select primary or backup directly or through its shared router`
    )
    assert.match(routingSource, /backupStripeEnabled: true/)
    assert.match(
      source,
      /await verifyStripePaymentRouteCanCharge\((?:paymentRoute|stripePaymentRoute)\)/
    )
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
    assert.match(routeSource, /getStripeRequestOptions\((?:runtime|stripeRuntime)\)/)
    assert.match(routeSource, /stripeProcessor: (?:runtime|stripeRuntime)\.processor/)
  }

  const mobileBookingSource = readFileSync(
    join(root, "src/app/api/mobile/schedule/book/route.ts"),
    "utf8"
  )
  assert.match(mobileBookingSource, /resolveStripePaymentRoute\(/)
  assert.match(mobileBookingSource, /backupStripeEnabled: true/)
  assert.match(mobileBookingSource, /await verifyStripeProcessorCanCharge\(selection\.stripeProcessor, selection\.paymentAccountId\)/)
  assert.match(
    mobileBookingSource,
    /stripeProcessor: (?:paymentRoute|stripePaymentRoute)\.processor/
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
    assert.match(clientSource, /parseProviderPaymentSession/)
    assert.match(clientSource, /<ProviderPaymentCheckout/)
    assert.match(clientSource, /session=\{paymentSession\}/)
  }

  const membershipSource = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
  assert.ok(
    (membershipSource.match(/backupStripeEnabled: true/g) || []).length >= 2,
    "membership and pack rebilling should load the HQ backup Stripe toggle"
  )
  assert.match(membershipSource, /stripeProcessor: normalizeStripeProcessor\(input\.stripeProcessor\)/)
  assert.match(membershipSource, /getStripeRuntime\(stripeProcessor, plan\.stripeConnectedAccountId\)/)
  assert.match(membershipSource, /getStripeRequestOptions\(runtime/)
  assert.match(membershipSource, /idempotencyKey: `pack-auto-renew:/)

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
    /expectedLivemode: String\(process\.env\.STRIPE_SECRET_KEY \|\| ""\)\.startsWith\("sk_live_"\)/,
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
    /where: \{ stripeSubscriptionId: subscription\.id, stripeProcessor: context\.processor \}/,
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
    "STRIPE_EMERGENCY_FALLBACK_ENABLED",
  ]) {
    assert.match(envExample, new RegExp(`^${envName}=`, "m"), `.env.example should document ${envName}`)
  }
  assert.doesNotMatch(
    envExample,
    /STRIPE_BACKUP_APPROVAL_REFERENCE|STRIPE_BACKUP_STUDIOS|STRIPE_BACKUP_EXPIRES_AT/
  )
  assert.match(envExample, /^STRIPE_BACKUP_ENABLED="false"$/m)
  assert.match(envExample, /^STRIPE_EMERGENCY_FALLBACK_ENABLED="false"$/m)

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
  assert.match(
    hqToggleRoute,
    /if \(reason\.length < 8 \|\| reason\.length > 500\)[\s\S]*8-500 characters/,
    "every HQ emergency-routing change should require a bounded audit reason"
  )

  const enableStart = hqToggleRoute.indexOf("if (enabled) {")
  const disableStart = hqToggleRoute.indexOf("} else if (studio.backupStripeEnabled)", enableStart)
  const studioUpdateStart = hqToggleRoute.indexOf("const updatedStudio = await db.studio.update", disableStart)
  assert.ok(enableStart >= 0 && disableStart > enableStart && studioUpdateStart > disableStart)
  const enableBranch = hqToggleRoute.slice(enableStart, disableStart)
  const disableBranch = hqToggleRoute.slice(disableStart, studioUpdateStart)
  for (const requiredEnableGate of [
    "isStripeEmergencyFallbackEnabled()",
    "isBackupStripeMasterEnabled()",
    "configuration.chargeReady",
    "verifyStripeProcessorCanCharge(STRIPE_PROCESSOR_BACKUP, configuration.accountId)",
  ]) {
    assert.ok(
      enableBranch.includes(requiredEnableGate),
      `HQ Stripe activation should enforce ${requiredEnableGate}`
    )
  }
  assert.match(
    hqToggleRoute.slice(studioUpdateStart),
    /backupStripeEnabled: enabled,[\s\S]*enabled[\s\S]*\? \{ paymentProvider: "STRIPE" as const, paymentProviderUpdatedAt: new Date\(\) \}/,
    "enabling the emergency backup must explicitly route future studio payments to Stripe"
  )
  assert.match(
    disableBranch,
    /provider: "RYFT"[\s\S]*isDefault: true[\s\S]*activateStudioRyftProvider\(defaultRyftAccount\)/,
    "disabling emergency Stripe must pass through the full Ryft activation-readiness gate"
  )
  assert.doesNotMatch(
    hqToggleRoute,
    /db\.(?:payment|paymentRefund|clientBookingPlan|vaultSubscriber|vaultEnrollment)\.(?:update|updateMany|delete|deleteMany)/,
    "an emergency provider switch must not rewrite historical provider-pinned financial records"
  )
  assert.match(
    hqToggleRoute,
    /previousProvider: studio\.paymentProvider,[\s\S]*nextProvider: updatedStudio\.paymentProvider,[\s\S]*reason,[\s\S]*actorUserId: session\.user\.id/,
    "HQ emergency routing changes should retain operator audit context"
  )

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
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
