import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"

type Probe =
  | { kind: "table"; table: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "enum"; name: string }
  | { kind: "enumValue"; name: string; value: string }
  | { kind: "index"; name: string }
  | { kind: "constraint"; name: string; table?: string; validated?: boolean }

type SqlReadinessCheck = {
  sqlFile: string
  probes: Probe[]
  required?: boolean
  pendingReason?: string
}

const repoRoot = process.cwd()

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) return

  const source = readFileSync(filePath, "utf8")
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue

    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match) continue

    const [, key, rawValue] = match
    if (process.env[key] !== undefined) continue

    const value = rawValue
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2")
      .replace(/\\n/g, "\n")

    process.env[key] = value
  }
}

loadEnvFile(path.join(repoRoot, ".env.local"))
loadEnvFile(path.join(repoRoot, ".env"))

const databaseUrl = process.env.SQL_RLS_DATABASE_URL || process.env.DIRECT_URL || process.env.DATABASE_URL

if (!databaseUrl) {
  console.error("Missing database URL. Set SQL_RLS_DATABASE_URL, DIRECT_URL, or DATABASE_URL.")
  process.exit(1)
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl,
    },
  },
})

const ryftPaymentEnums = {
  PaymentProvider: ["STRIPE", "RYFT"],
  PaymentAccountStatus: ["PENDING", "ACTION_REQUIRED", "ACTIVE", "RESTRICTED", "DISABLED"],
  PaymentMethodReferenceStatus: ["ACTIVE", "INACTIVE", "EXPIRED", "REVOKED", "DELETED"],
  PaymentOperationType: [
    "CREATE_PAYMENT",
    "CONFIRM_PAYMENT",
    "CAPTURE_PAYMENT",
    "VOID_PAYMENT",
    "CHARGE_SAVED_METHOD",
    "CREATE_REFUND",
    "CREATE_CUSTOMER",
    "SYNC_PAYMENT_METHOD",
    "CREATE_ACCOUNT",
    "CREATE_ACCOUNT_LINK",
    "CREATE_PAYOUT",
  ],
  PaymentOperationStatus: [
    "RESERVED",
    "IN_PROGRESS",
    "REQUIRES_ACTION",
    "SUCCEEDED",
    "RETRYABLE_FAILED",
    "TERMINAL_FAILED",
    "CANCELED",
  ],
  PaymentWebhookEventStatus: [
    "RECEIVED",
    "PROCESSING",
    "PROCESSED",
    "RETRYABLE_FAILED",
    "DEAD_LETTER",
    "IGNORED",
  ],
  StoredCredentialUsage: ["RECURRING", "UNSCHEDULED"],
  StoredPaymentConsentStatus: ["ACTIVE", "REVOKED", "SUPERSEDED", "EXPIRED"],
} as const

const ryftPaymentEnumProbes: Probe[] = Object.entries(ryftPaymentEnums).flatMap(
  ([name, values]) => [
    { kind: "enum" as const, name },
    ...values.map((value) => ({ kind: "enumValue" as const, name, value })),
  ]
)

function columnProbes(table: string, columns: readonly string[]): Probe[] {
  return columns.map((column) => ({ kind: "column", table, column }))
}

const ryftPaymentColumnProbes: Probe[] = [
  ...columnProbes("Studio", ["paymentProvider", "paymentProviderUpdatedAt"]),
  ...columnProbes("ClientBookingPlan", [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
  ]),
  ...columnProbes("Payment", [
    "provider",
    "providerAccountScopeId",
    "providerPaymentSessionId",
    "providerTransactionId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "checkoutContext",
  ]),
  ...columnProbes("PaymentRefund", [
    "provider",
    "providerAccountScopeId",
    "providerRefundId",
    "providerEventId",
  ]),
  ...columnProbes("VaultEnrollment", [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
    "lastBillingAttemptAt",
    "billingInProgress",
    "billingAttemptCount",
    "nextBillingRetryAt",
    "billingFailureMessage",
  ]),
  ...columnProbes("VaultSubscriber", [
    "paymentProvider",
    "providerAccountScopeId",
    "providerCustomerId",
    "providerPaymentMethodId",
    "initialProviderPaymentId",
    "lastBillingAttemptAt",
    "billingInProgress",
    "billingAttemptCount",
    "nextBillingRetryAt",
    "billingFailureMessage",
  ]),
  ...columnProbes("PaymentAccount", [
    "id",
    "provider",
    "providerAccountId",
    "label",
    "currency",
    "country",
    "businessName",
    "isDefault",
    "status",
    "chargesEnabled",
    "payoutsEnabled",
    "detailsSubmitted",
    "onboardingComplete",
    "capabilities",
    "metadata",
    "disabledAt",
    "createdAt",
    "updatedAt",
    "studioId",
    "locationId",
  ]),
  ...columnProbes("PaymentCustomer", [
    "id",
    "provider",
    "accountScopeId",
    "providerCustomerId",
    "emailSnapshot",
    "metadata",
    "createdAt",
    "updatedAt",
    "studioId",
    "clientId",
  ]),
  ...columnProbes("PaymentMethodReference", [
    "id",
    "provider",
    "accountScopeId",
    "providerPaymentMethodId",
    "providerCustomerId",
    "type",
    "status",
    "brand",
    "last4",
    "expiryMonth",
    "expiryYear",
    "fingerprint",
    "isDefault",
    "reusable",
    "metadata",
    "createdAt",
    "updatedAt",
    "studioId",
    "clientId",
  ]),
  ...columnProbes("PaymentOperation", [
    "id",
    "provider",
    "accountScopeId",
    "operationKey",
    "type",
    "status",
    "requestFingerprint",
    "providerResourceId",
    "providerRequestId",
    "amountMinor",
    "currency",
    "attemptCount",
    "leaseOwner",
    "leaseExpiresAt",
    "lastAttemptAt",
    "nextRetryAt",
    "completedAt",
    "lastErrorCode",
    "lastErrorMessage",
    "requestMetadata",
    "responseMetadata",
    "createdAt",
    "updatedAt",
    "studioId",
    "paymentId",
  ]),
  ...columnProbes("PaymentWebhookEvent", [
    "id",
    "provider",
    "accountScopeId",
    "providerEventId",
    "eventType",
    "payload",
    "signature",
    "requestId",
    "status",
    "attemptCount",
    "nextAttemptAt",
    "leaseOwner",
    "leaseExpiresAt",
    "providerCreatedAt",
    "receivedAt",
    "processedAt",
    "lastErrorCode",
    "lastErrorMessage",
    "createdAt",
    "updatedAt",
    "studioId",
  ]),
  ...columnProbes("StoredPaymentConsent", [
    "id",
    "provider",
    "accountScopeId",
    "providerPaymentMethodId",
    "usage",
    "status",
    "consentVersion",
    "consentSource",
    "termsUrl",
    "termsTextHash",
    "initialProviderPaymentId",
    "evidence",
    "consentedAt",
    "revokedAt",
    "expiresAt",
    "createdAt",
    "updatedAt",
    "studioId",
    "clientId",
  ]),
]

const ryftPaymentIndexNames = [
  "Payment_provider_providerAccountScopeId_providerPaymentSess_key",
  "PaymentRefund_provider_providerAccountScopeId_providerRefun_key",
  "ClientBookingPlan_paymentProvider_providerAccountScopeId_idx",
  "VaultSubscriber_paymentProvider_providerAccountScopeId_idx",
  "VaultEnrollment_paymentProvider_subscriptionStatus_nextBill_idx",
  "VaultEnrollment_paymentProvider_providerAccountScopeId_idx",
  "VaultSubscriber_provider_initialPayment_key",
  "PaymentAccount_provider_providerAccountId_key",
  "PaymentAccount_studioId_provider_providerAccountId_key",
  "PaymentAccount_studioId_provider_isDefault_idx",
  "PaymentAccount_studioId_provider_status_idx",
  "PaymentAccount_studioId_provider_locationId_currency_idx",
  "PaymentCustomer_clientId_provider_accountScopeId_key",
  "PaymentCustomer_provider_accountScopeId_providerCustomerId_key",
  "PaymentCustomer_studioId_provider_accountScopeId_idx",
  "PaymentCustomer_provider_providerCustomerId_idx",
  "PaymentMethodReference_provider_accountScopeId_providerPaym_key",
  "PaymentMethodReference_clientId_provider_accountScopeId_sta_idx",
  "PaymentMethodReference_studioId_provider_accountScopeId_idx",
  "PaymentMethodReference_provider_accountScopeId_providerCust_idx",
  "PaymentOperation_provider_accountScopeId_operationKey_key",
  "PaymentOperation_studioId_status_nextRetryAt_idx",
  "PaymentOperation_provider_accountScopeId_status_leaseExpire_idx",
  "PaymentOperation_paymentId_type_status_idx",
  "PaymentOperation_provider_accountScopeId_providerResourceId_idx",
  "PaymentWebhookEvent_provider_accountScopeId_providerEventId_key",
  "PaymentWebhookEvent_status_nextAttemptAt_receivedAt_idx",
  "PaymentWebhookEvent_provider_accountScopeId_providerCreated_idx",
  "PaymentWebhookEvent_studioId_receivedAt_idx",
  "StoredPaymentConsent_provider_accountScopeId_providerPaymen_key",
  "StoredPaymentConsent_clientId_provider_accountScopeId_statu_idx",
  "StoredPaymentConsent_studioId_status_expiresAt_idx",
  "StoredPaymentConsent_provider_accountScopeId_initialProvide_idx",
  "StoredPaymentConsent_provider_accountScopeId_providerPaymen_idx",
] as const

const ryftPaymentForeignKeys = [
  ["PaymentAccount", "PaymentAccount_studioId_fkey"],
  ["PaymentAccount", "PaymentAccount_locationId_fkey"],
  ["PaymentCustomer", "PaymentCustomer_studioId_fkey"],
  ["PaymentCustomer", "PaymentCustomer_clientId_fkey"],
  ["PaymentMethodReference", "PaymentMethodReference_studioId_fkey"],
  ["PaymentMethodReference", "PaymentMethodReference_clientId_fkey"],
  ["PaymentMethodReference", "PaymentMethodReference_provider_accountScopeId_providerCus_fkey"],
  ["PaymentOperation", "PaymentOperation_studioId_fkey"],
  ["PaymentOperation", "PaymentOperation_paymentId_fkey"],
  ["PaymentWebhookEvent", "PaymentWebhookEvent_studioId_fkey"],
  ["StoredPaymentConsent", "StoredPaymentConsent_studioId_fkey"],
  ["StoredPaymentConsent", "StoredPaymentConsent_clientId_fkey"],
  ["StoredPaymentConsent", "StoredPaymentConsent_provider_accountScopeId_providerPayme_fkey"],
] as const

const readinessChecks: SqlReadinessCheck[] = [
  {
    sqlFile: "prisma/sql/add_wave2_client_notes_and_cancellation_window.sql",
    probes: [
      { kind: "column", table: "Studio", column: "nonRefundableCancellationHours" },
      { kind: "table", table: "ClientNote" },
      { kind: "column", table: "ClientNote", column: "editedByUserId" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_wave3_booking_flow_config.sql",
    probes: [
      { kind: "column", table: "StudioAppConfig", column: "bookingFlowConfig" },
      { kind: "column", table: "ClassType", column: "bookingFlowConfig" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_wave4_growth_reviews.sql",
    probes: [
      { kind: "enumValue", name: "AutomationTrigger", value: "REVIEW_REQUEST" },
      { kind: "enum", name: "TeacherReviewStatus" },
      { kind: "column", table: "StudioAppConfig", column: "reviewAutoPublishMinRating" },
      { kind: "column", table: "Automation", column: "reviewRequestFrequency" },
      { kind: "table", table: "TeacherReview" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_automation_jobs.sql",
    probes: [
      { kind: "enum", name: "AutomationJobStatus" },
      { kind: "table", table: "AutomationJob" },
      { kind: "table", table: "AutomationStep" },
      { kind: "column", table: "AutomationJob", column: "stopOnBooking" },
      { kind: "index", name: "AutomationJob_status_runAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_location_session_timezones.sql",
    probes: [
      { kind: "column", table: "Studio", column: "timezone" },
      { kind: "column", table: "Location", column: "timezone" },
      { kind: "column", table: "ClassSession", column: "timezone" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_owner_social_event_registrations.sql",
    probes: [
      { kind: "column", table: "SocialEventRegistration", column: "userId" },
      { kind: "index", name: "SocialEventRegistration_userId_createdAt_idx" },
      { kind: "constraint", name: "SocialEventRegistration_userId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_automation_segment_targeting.sql",
    probes: [
      { kind: "column", table: "Automation", column: "segmentId" },
      { kind: "index", name: "Automation_segmentId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_multi_segment_targets.sql",
    probes: [
      { kind: "table", table: "CampaignSegmentTarget" },
      { kind: "table", table: "AutomationSegmentTarget" },
      { kind: "index", name: "CampaignSegmentTarget_segmentId_idx" },
      { kind: "index", name: "AutomationSegmentTarget_segmentId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_waves5_6_7_foundation.sql",
    probes: [
      { kind: "enum", name: "PaymentOrigin" },
      { kind: "enum", name: "PaymentCollectionMethod" },
      { kind: "enumValue", name: "ProductCategory", value: "DRINKS" },
      { kind: "column", table: "ClassFlowContent", column: "createdByTeacherId" },
      { kind: "column", table: "ClassFlowContent", column: "inspirationTimestampSeconds" },
      { kind: "column", table: "Payment", column: "cardPresent" },
      { kind: "column", table: "Payment", column: "origin" },
      { kind: "column", table: "Product", column: "isThirdPartyBrand" },
      { kind: "column", table: "StudioAppConfig", column: "teacherClassFlowContributionEnabled" },
      { kind: "column", table: "StudioStore", column: "showOnBookingEmbed" },
      { kind: "table", table: "StudioServiceRequest" },
      { kind: "table", table: "SocialTrainingModuleComment" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_store_custom_products_and_embed_offers.sql",
    probes: [
      { kind: "column", table: "Product", column: "createdByStudioId" },
      { kind: "column", table: "StudioProduct", column: "showOnBookingEmbed" },
      { kind: "column", table: "StudioProduct", column: "bookingEmbedLabel" },
      { kind: "index", name: "Product_createdByStudioId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_wave6_7_forms_and_client_purchases.sql",
    probes: [
      { kind: "enum", name: "ClientFormRequestStatus" },
      { kind: "enum", name: "ClientFormDeliveryChannel" },
      { kind: "enum", name: "OrderFulfillmentMethod" },
      { kind: "column", table: "MerchOrder", column: "fulfillmentMethod" },
      { kind: "column", table: "MerchOrder", column: "initiatedByUserId" },
      { kind: "column", table: "MerchOrder", column: "paymentId" },
      { kind: "table", table: "ClientFormRequest" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_form_request_submission_versioning.sql",
    probes: [
      { kind: "column", table: "ClientFormSubmission", column: "requestId" },
      { kind: "index", name: "ClientFormSubmission_clientId_templateId_idx" },
      { kind: "index", name: "ClientFormSubmission_requestId_key" },
      { kind: "constraint", name: "ClientFormSubmission_requestId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_form_signed_evidence.sql",
    probes: [
      { kind: "column", table: "ClientFormRequest", column: "signedEvidenceHash" },
      { kind: "column", table: "ClientFormRequest", column: "signedEvidenceJson" },
      { kind: "column", table: "ClientFormRequest", column: "signedCopyGeneratedAt" },
      { kind: "index", name: "ClientFormRequest_signedEvidenceHash_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_forms_contact_and_automation_links.sql",
    probes: [
      { kind: "column", table: "ClientFormTemplate", column: "contactName" },
      { kind: "column", table: "ClientFormTemplate", column: "contactEmail" },
      { kind: "column", table: "ClientFormTemplate", column: "contactPhone" },
      { kind: "column", table: "Automation", column: "formTemplateId" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_forms_template_content.sql",
    probes: [{ kind: "column", table: "ClientFormTemplate", column: "content" }],
  },
  {
    sqlFile: "prisma/sql/add_wave7_form_snapshots_and_soft_delete.sql",
    probes: [
      { kind: "column", table: "ClientFormTemplate", column: "deletedAt" },
      { kind: "column", table: "ClientFormRequest", column: "snapshotTitle" },
      { kind: "column", table: "ClientFormRequest", column: "snapshotSchemaJson" },
      { kind: "column", table: "ClientFormRequest", column: "recipientEmail" },
      { kind: "column", table: "ClientFormRequest", column: "sentFromEmail" },
      { kind: "column", table: "ClientFormRequest", column: "signedIpAddress" },
      { kind: "index", name: "ClientFormTemplate_studioId_deletedAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_client_form_audit_events.sql",
    required: false,
    pendingReason: "Apply this additive table before treating signed form audit evidence as complete.",
    probes: [
      { kind: "table", table: "ClientFormAuditEvent" },
      { kind: "column", table: "ClientFormAuditEvent", column: "metadataJson" },
      { kind: "column", table: "ClientFormAuditEvent", column: "requestId" },
      { kind: "index", name: "ClientFormAuditEvent_requestId_createdAt_idx" },
      { kind: "constraint", name: "ClientFormAuditEvent_requestId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_feature_visibility_config.sql",
    probes: [{ kind: "column", table: "StudioAppConfig", column: "featureVisibilityConfig" }],
  },
  {
    sqlFile: "prisma/sql/add_platform_feature_visibility_config.sql",
    probes: [{ kind: "column", table: "PlatformSetting", column: "featureVisibilityConfig" }],
  },
  {
    sqlFile: "prisma/sql/add_demo_feature_visibility_config.sql",
    probes: [{ kind: "column", table: "PlatformSetting", column: "demoFeatureVisibilityConfig" }],
  },
  {
    sqlFile: "prisma/sql/add_social_flow_event_platform_event_id.sql",
    probes: [
      { kind: "column", table: "SocialMediaFlowEvent", column: "platformEventId" },
      { kind: "index", name: "SocialMediaFlowEvent_platformEventId_key" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_multi_stripe_accounts.sql",
    probes: [
      { kind: "column", table: "Studio", column: "multiStripeAccountsAllowed" },
      { kind: "column", table: "Studio", column: "multiStripeAccountsEnabled" },
      { kind: "enum", name: "StudioStripeAccountStatus" },
      { kind: "table", table: "StudioStripeAccount" },
      { kind: "table", table: "ClientStripeCustomer" },
      { kind: "column", table: "Payment", column: "stripeConnectedAccountId" },
      { kind: "column", table: "ClientBookingPlan", column: "stripeConnectedAccountId" },
      { kind: "column", table: "VaultSubscriber", column: "stripeConnectedAccountId" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_multi_stripe_accounts_allowed.sql",
    probes: [{ kind: "column", table: "Studio", column: "multiStripeAccountsAllowed" }],
  },
  {
    sqlFile: "prisma/sql/add_backup_stripe_processor.sql",
    probes: [
      { kind: "column", table: "Payment", column: "stripeProcessor" },
      { kind: "column", table: "Payment", column: "backupSettlementBatchReference" },
      { kind: "column", table: "Payment", column: "backupSettledAt" },
      { kind: "column", table: "Payment", column: "backupSettlementPaidAmountMinor" },
      { kind: "column", table: "Payment", column: "backupSettlementApprovedBy" },
      { kind: "column", table: "ClientStripeCustomer", column: "stripeProcessor" },
      { kind: "column", table: "ClientBookingPlan", column: "stripeProcessor" },
      { kind: "column", table: "VaultSubscriber", column: "stripeProcessor" },
      { kind: "constraint", name: "Payment_stripeProcessor_check" },
      { kind: "constraint", name: "Payment_backupSettlement_fields_check" },
      { kind: "constraint", name: "ClientStripeCustomer_stripeProcessor_check" },
      { kind: "constraint", name: "ClientBookingPlan_stripeProcessor_check" },
      { kind: "constraint", name: "VaultSubscriber_stripeProcessor_check" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_backup_stripe_toggle.sql",
    probes: [{ kind: "column", table: "Studio", column: "backupStripeEnabled" }],
  },
  {
    sqlFile: "prisma/sql/add_payment_refund_ledger.sql",
    probes: [
      { kind: "enum", name: "PaymentRefundStatus" },
      { kind: "table", table: "PaymentRefund" },
      { kind: "column", table: "PaymentRefund", column: "attemptNumber" },
      { kind: "column", table: "PaymentRefund", column: "stripeAccountScopeId" },
      { kind: "column", table: "Booking", column: "cashPaidAmountMinor" },
      { kind: "column", table: "Payment", column: "bookingCashAllocations" },
      { kind: "constraint", name: "PaymentRefund_paymentId_fkey" },
      { kind: "constraint", name: "PaymentRefund_lifecycle_check" },
      { kind: "constraint", name: "Booking_cashPaidAmountMinor_check" },
      { kind: "index", name: "PaymentRefund_paymentId_operationKey_attemptNumber_key" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_location_scoped_credits.sql",
    probes: [
      { kind: "column", table: "Studio", column: "locationScopedCreditsEnabled" },
      { kind: "column", table: "ClientBookingPlan", column: "locationId" },
      { kind: "table", table: "ClientLocationCreditBalance" },
      { kind: "table", table: "ClientCreditLedger" },
      { kind: "index", name: "ClientLocationCreditBalance_clientId_locationId_key" },
      { kind: "index", name: "ClientCreditLedger_studioId_clientId_createdAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_entitlement_credit_grants.sql",
    probes: [
      { kind: "enum", name: "ClientCreditGrantKind" },
      { kind: "enum", name: "ClientCreditGrantStatus" },
      { kind: "table", table: "ClientCreditGrant" },
      { kind: "column", table: "ClientCreditLedger", column: "clientCreditGrantId" },
      { kind: "column", table: "ClientBookingPlan", column: "creditsPerInterval" },
      { kind: "column", table: "ClientBookingPlan", column: "currentIntervalEnd" },
      { kind: "column", table: "ClientBookingPlan", column: "stripeCustomerId" },
      { kind: "index", name: "ClientCreditGrant_studioId_clientId_status_idx" },
      { kind: "index", name: "ClientCreditLedger_clientCreditGrantId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_membership_advance_booking_reservations.sql",
    probes: [
      { kind: "column", table: "Booking", column: "membershipCreditPlanId" },
      { kind: "column", table: "Booking", column: "membershipCreditStatus" },
      { kind: "column", table: "Booking", column: "membershipCreditIntervalStart" },
      { kind: "column", table: "Booking", column: "membershipCreditIntervalEnd" },
      { kind: "index", name: "Booking_membershipCreditPlanId_membershipCreditStatus_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_teacher_booking_multi_seat.sql",
    probes: [
      { kind: "column", table: "Client", column: "isGuest" },
      { kind: "column", table: "Booking", column: "bookingGroupId" },
      { kind: "column", table: "Booking", column: "seatNumber" },
      { kind: "column", table: "Booking", column: "attendeeName" },
      { kind: "column", table: "Booking", column: "attendeeEmail" },
      { kind: "column", table: "Booking", column: "isPrimarySeat" },
      { kind: "enumValue", name: "PaymentCollectionMethod", value: "EXTERNAL" },
      { kind: "index", name: "Booking_clientId_classSessionId_status_idx" },
      { kind: "index", name: "Booking_bookingGroupId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_reporting_performance_indexes.sql",
    probes: [
      { kind: "index", name: "Payment_studioId_currency_createdAt_idx" },
      { kind: "index", name: "Payment_studioId_status_createdAt_idx" },
      { kind: "index", name: "MerchOrder_storeId_paymentStatus_paidAt_idx" },
      { kind: "index", name: "MerchOrder_storeId_paymentStatus_createdAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_report_snapshots.sql",
    probes: [
      { kind: "table", table: "StudioReportSnapshot" },
      { kind: "index", name: "StudioReportSnapshot_studioId_expiresAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_report_freshness.sql",
    probes: [
      { kind: "table", table: "StudioReportFreshness" },
      { kind: "column", table: "StudioReportSnapshot", column: "version" },
      { kind: "index", name: "StudioReportSnapshot_studioId_version_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_teacher_module_toggles.sql",
    probes: [
      { kind: "column", table: "Studio", column: "teacherInboxEnabled" },
      { kind: "column", table: "Studio", column: "teacherReportsEnabled" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_waitlist_notification_channels.sql",
    probes: [
      { kind: "column", table: "StudioAppConfig", column: "waitlistEmailEnabled" },
      { kind: "column", table: "StudioAppConfig", column: "waitlistSmsEnabled" },
      { kind: "column", table: "StudioAppConfig", column: "waitlistChatEnabled" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_reformed_launch_email_audit.sql",
    required: false,
    pendingReason: "Reformed launch-specific email audit tables; required only before using the launch-email audit tooling.",
    probes: [
      { kind: "enum", name: "LaunchEmailAudience" },
      { kind: "enum", name: "LaunchEmailRunStatus" },
      { kind: "enum", name: "LaunchEmailRecipientStatus" },
      { kind: "table", table: "LaunchEmailAuditRun" },
      { kind: "table", table: "LaunchEmailAuditRecipient" },
      { kind: "constraint", name: "LaunchEmailAuditRecipient_runId_fkey" },
      { kind: "index", name: "LaunchEmailAuditRun_studioId_audience_createdAt_idx" },
      { kind: "index", name: "LaunchEmailAuditRecipient_runId_status_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_client_marketing_consent.sql",
    probes: [
      { kind: "column", table: "Client", column: "marketingEmailOptIn" },
      { kind: "column", table: "Client", column: "marketingSmsOptIn" },
      { kind: "column", table: "Client", column: "marketingConsentSource" },
      { kind: "column", table: "Client", column: "marketingConsentUpdatedAt" },
      { kind: "index", name: "Client_studioId_marketingEmailOptIn_isActive_idx" },
      { kind: "index", name: "Client_studioId_marketingSmsOptIn_isActive_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_provider_neutral_payment_foundation.sql",
    probes: [
      ...ryftPaymentEnumProbes,
      ...ryftPaymentColumnProbes,
      { kind: "table", table: "PaymentAccount" },
      { kind: "table", table: "PaymentCustomer" },
      { kind: "table", table: "PaymentMethodReference" },
      { kind: "table", table: "PaymentOperation" },
      { kind: "table", table: "PaymentWebhookEvent" },
      { kind: "table", table: "StoredPaymentConsent" },
      ...ryftPaymentIndexNames.map((name) => ({ kind: "index" as const, name })),
      ...ryftPaymentForeignKeys.map(([table, name]) => ({
        kind: "constraint" as const,
        table,
        name,
        validated: true,
      })),
    ],
  },
]

const flaggedGrantTables = [
  "PublicApiKey",
  "StudioTypographyConfig",
  "StudioAppConfig",
  "StudioBrandingConfig",
  "MobilePushDevice",
  "StudioOnboardingConfig",
  "StudioTimeOffPolicyOverride",
  "TimeOffPolicy",
  "TimeOffRequest",
  "TimeOffBalance",
  "ClassSwapRequest",
  "ClientBookingPlan",
  "PlatformSetting",
  "StudioStripeAccount",
  "ClientStripeCustomer",
  "ClientLocationCreditBalance",
  "ClientCreditLedger",
  "PaymentRefund",
  "PaymentAccount",
  "PaymentCustomer",
  "PaymentMethodReference",
  "PaymentOperation",
  "PaymentWebhookEvent",
  "StoredPaymentConsent",
]

function describeProbe(probe: Probe) {
  if (probe.kind === "table") return `table ${probe.table}`
  if (probe.kind === "column") return `column ${probe.table}.${probe.column}`
  if (probe.kind === "enum") return `enum ${probe.name}`
  if (probe.kind === "enumValue") return `enum value ${probe.name}.${probe.value}`
  if (probe.kind === "index") return `index ${probe.name}`
  return `constraint ${probe.name}`
}

async function probeExists(probe: Probe) {
  if (probe.kind === "table") {
    const regclass = `public."${probe.table}"`
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass(${regclass}) IS NOT NULL AS ok`
    return rows[0]?.ok === true
  }

  if (probe.kind === "column") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = ${probe.table}
          AND column_name = ${probe.column}
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  if (probe.kind === "enum") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_type
        WHERE typname = ${probe.name}
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  if (probe.kind === "enumValue") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = ${probe.name}
          AND e.enumlabel = ${probe.value}
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  if (probe.kind === "index") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname = ${probe.name}
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  const constraintTable = probe.table ? `public."${probe.table}"` : null
  const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = ${probe.name}
        AND (${constraintTable}::text IS NULL OR conrelid = to_regclass(${constraintTable}))
        AND (${probe.validated ?? null}::boolean IS NULL OR convalidated = ${probe.validated ?? null})
    ) AS ok
  `
  return rows[0]?.ok === true
}

async function verifyRls() {
  const rows = await prisma.$queryRaw<{ total: bigint; disabled: bigint }[]>`
    SELECT
      COUNT(*)::bigint AS total,
      COUNT(*) FILTER (WHERE NOT rowsecurity)::bigint AS disabled
    FROM pg_tables
    WHERE schemaname = 'public'
  `
  const total = Number(rows[0]?.total ?? 0)
  const disabled = Number(rows[0]?.disabled ?? 0)
  return { total, disabled }
}

async function verifyFlaggedGrants() {
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
      AND table_name = ANY(${flaggedGrantTables})
  `
  return Number(rows[0]?.count ?? 0)
}

async function main() {
  const failures: string[] = []
  const pending: string[] = []
  const pendingReasons = readinessChecks.flatMap((check) =>
    check.required === false && check.pendingReason ? [check.pendingReason] : []
  )

  for (const check of readinessChecks) {
    const absoluteSqlPath = path.join(repoRoot, check.sqlFile)
    if (!existsSync(absoluteSqlPath)) {
      failures.push(`${check.sqlFile}: SQL file is missing from the repo`)
      continue
    }

    for (const probe of check.probes) {
      const ok = await probeExists(probe)
      if (!ok) {
        const message = `${check.sqlFile}: missing ${describeProbe(probe)}`
        if (check.required === false) pending.push(message)
        else failures.push(message)
      }
    }
  }

  const rls = await verifyRls()
  if (rls.disabled > 0) {
    failures.push(`RLS disabled on ${rls.disabled} public table(s) out of ${rls.total}`)
  }

  const flaggedGrantCount = await verifyFlaggedGrants()
  if (flaggedGrantCount > 0) {
    failures.push(`Found ${flaggedGrantCount} anon/authenticated grant(s) on flagged public tables`)
  }

  if (failures.length > 0) {
    console.error("SQL/RLS readiness verification failed:")
    for (const failure of failures) console.error(`- ${failure}`)
    if (pending.length > 0) {
      console.error(`- pending additive rollout checks: ${pending.length}`)
      for (const item of pending) console.error(`  - ${item}`)
      for (const reason of pendingReasons) console.error(`  - ${reason}`)
    }
    console.error(`- public tables checked for RLS: ${rls.total}`)
    console.error(`- public tables with RLS disabled: ${rls.disabled}`)
    console.error(`- flagged anon/authenticated grants: ${flaggedGrantCount}`)
    await prisma.$disconnect()
    process.exit(1)
  }

  console.log(`SQL/RLS readiness verification passed for required rollout checks.`)
  console.log(`- standalone SQL files checked: ${readinessChecks.length}`)
  if (pending.length > 0) {
    console.log(`- pending additive rollout checks: ${pending.length}`)
    for (const item of pending) console.log(`  - ${item}`)
    for (const reason of pendingReasons) console.log(`  - ${reason}`)
  }
  console.log(`- public tables checked for RLS: ${rls.total}`)
  console.log(`- public tables with RLS disabled: ${rls.disabled}`)
  console.log(`- flagged anon/authenticated grants: ${flaggedGrantCount}`)

  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error(error)
  await prisma.$disconnect()
  process.exit(1)
})
