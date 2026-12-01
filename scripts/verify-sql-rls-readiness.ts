import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"
import { requireProviderPaymentMigrationTarget } from "./lib/provider-payment-migration-target"

type Probe =
  | { kind: "table"; table: string }
  /** A view outside public, schema-qualified, e.g. breeze.gift_vouchers. */
  | { kind: "view"; name: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "enum"; name: string }
  | { kind: "enumValue"; name: string; value: string }
  | { kind: "index"; name: string }
  | { kind: "constraint"; name: string }
  | { kind: "validatedConstraint"; name: string }
  | { kind: "constraintDefinitionIncludes"; name: string; fragment: string }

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

let databaseUrl: string | undefined
if (process.env.PAYMENT_PROVIDER_MIGRATION_TEST_RUNTIME === "true") {
  databaseUrl = requireProviderPaymentMigrationTarget(process.env).connectionUrl
} else {
  loadEnvFile(path.join(repoRoot, ".env.local"))
  loadEnvFile(path.join(repoRoot, ".env"))
  databaseUrl = process.env.SQL_RLS_DATABASE_URL || process.env.DIRECT_URL || process.env.DATABASE_URL
}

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
    sqlFile: "prisma/sql/add_giftable_credit_purchases.sql",
    probes: [
      { kind: "column", table: "StudioAppConfig", column: "giftCreditConfig" },
      { kind: "enumValue", name: "ClientCreditGrantKind", value: "GIFT" },
      { kind: "enumValue", name: "PaymentOrigin", value: "GIFT" },
      { kind: "enum", name: "GiftPurchaseStatus" },
      { kind: "enum", name: "GiftDeliveryStatus" },
      { kind: "table", table: "GiftPurchase" },
      { kind: "table", table: "GiftPurchaseEvent" },
      { kind: "index", name: "GiftPurchase_claimTokenHash_key" },
      { kind: "constraint", name: "GiftPurchase_paymentId_fkey" },
      { kind: "constraint", name: "GiftPurchase_creditGrantId_fkey" },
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
    sqlFile: "prisma/sql/add_campaign_deliveries.sql",
    probes: [
      { kind: "enum", name: "CampaignDeliveryStatus" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "PENDING" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "PROCESSING" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "SENT" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "DELIVERED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "OPENED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "CLICKED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "SKIPPED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "FAILED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "BOUNCED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "COMPLAINED" },
      { kind: "enumValue", name: "CampaignDeliveryStatus", value: "CANCELLED" },
      { kind: "table", table: "CampaignDelivery" },
      { kind: "column", table: "Campaign", column: "queuedAt" },
      { kind: "column", table: "Campaign", column: "dispatchScheduledAt" },
      { kind: "column", table: "Campaign", column: "dispatchProviderMessageId" },
      { kind: "column", table: "Campaign", column: "skippedCount" },
      { kind: "column", table: "CampaignDelivery", column: "status" },
      { kind: "column", table: "CampaignDelivery", column: "channel" },
      { kind: "column", table: "CampaignDelivery", column: "idempotencyKey" },
      { kind: "column", table: "CampaignDelivery", column: "runAt" },
      { kind: "column", table: "CampaignDelivery", column: "attempts" },
      { kind: "column", table: "CampaignDelivery", column: "providerMessageId" },
      { kind: "column", table: "CampaignDelivery", column: "messageId" },
      { kind: "column", table: "CampaignDelivery", column: "providerAttemptedAt" },
      { kind: "column", table: "CampaignDelivery", column: "clientId" },
      { kind: "column", table: "CampaignDelivery", column: "clientRecordId" },
      { kind: "column", table: "CampaignDelivery", column: "unsubscribeUrl" },
      { kind: "index", name: "CampaignDelivery_idempotencyKey_key" },
      { kind: "index", name: "CampaignDelivery_providerMessageId_key" },
      { kind: "index", name: "CampaignDelivery_messageId_key" },
      { kind: "index", name: "CampaignDelivery_campaignId_clientId_key" },
      { kind: "index", name: "CampaignDelivery_status_runAt_idx" },
      { kind: "index", name: "CampaignDelivery_campaignId_status_runAt_idx" },
      { kind: "index", name: "CampaignDelivery_studioId_status_runAt_idx" },
      { kind: "index", name: "CampaignDelivery_clientId_runAt_idx" },
      { kind: "index", name: "CampaignDelivery_clientRecordId_idx" },
      { kind: "constraint", name: "CampaignDelivery_campaignId_fkey" },
      { kind: "constraint", name: "CampaignDelivery_studioId_fkey" },
      { kind: "constraint", name: "CampaignDelivery_clientRecordId_fkey" },
      { kind: "constraint", name: "CampaignDelivery_messageId_fkey" },
      { kind: "constraint", name: "CampaignDelivery_attempts_check" },
      { kind: "validatedConstraint", name: "CampaignDelivery_campaignId_fkey" },
      { kind: "validatedConstraint", name: "CampaignDelivery_studioId_fkey" },
      { kind: "validatedConstraint", name: "CampaignDelivery_clientRecordId_fkey" },
      { kind: "validatedConstraint", name: "CampaignDelivery_messageId_fkey" },
      { kind: "validatedConstraint", name: "CampaignDelivery_attempts_check" },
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
    sqlFile: "prisma/sql/add_marketing_ab_tests_and_credit_triggers.sql",
    probes: [
      { kind: "enumValue", name: "AutomationTrigger", value: "CREDITS_LOW" },
      { kind: "column", table: "Campaign", column: "abTestEnabled" },
      { kind: "column", table: "Campaign", column: "variantBSubject" },
      { kind: "column", table: "Campaign", column: "variantBBody" },
      { kind: "column", table: "Campaign", column: "variantBHtmlBody" },
      { kind: "column", table: "CampaignDelivery", column: "variant" },
      { kind: "column", table: "Automation", column: "creditsThreshold" },
      { kind: "column", table: "AutomationStep", column: "variantB" },
      { kind: "column", table: "AutomationJob", column: "variant" },
      { kind: "column", table: "SpecialOffer", column: "creditsOnly" },
      { kind: "index", name: "Message_campaignId_idx" },
      { kind: "index", name: "Message_automationId_createdAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_automation_signup_and_segment_triggers.sql",
    probes: [
      { kind: "enumValue", name: "AutomationTrigger", value: "SIGNUP_NO_BOOKING" },
      { kind: "enumValue", name: "AutomationTrigger", value: "SEGMENT_JOINED" },
      { kind: "column", table: "Automation", column: "segmentSyncedAt" },
      { kind: "table", table: "AutomationSegmentMember" },
      { kind: "index", name: "AutomationSegmentMember_studioId_clientId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_email_link_clicks.sql",
    probes: [
      { kind: "table", table: "EmailLinkClick" },
      { kind: "index", name: "EmailLinkClick_eventKey_key" },
      { kind: "index", name: "EmailLinkClick_campaignId_idx" },
      { kind: "index", name: "EmailLinkClick_automationId_idx" },
      { kind: "constraint", name: "EmailLinkClick_messageId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_campaign_exclusion_targets.sql",
    probes: [
      { kind: "table", table: "CampaignExclusionTarget" },
      { kind: "index", name: "CampaignExclusionTarget_excludedCampaignId_idx" },
      { kind: "constraint", name: "CampaignExclusionTarget_distinct_campaigns_check" },
      { kind: "constraint", name: "CampaignExclusionTarget_campaignId_fkey" },
      { kind: "constraint", name: "CampaignExclusionTarget_excludedCampaignId_fkey" },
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
    sqlFile: "prisma/sql/add_studio_support_access.sql",
    probes: [
      { kind: "column", table: "User", column: "canImpersonateStudios" },
      { kind: "table", table: "StudioSupportAccessSession" },
      { kind: "table", table: "StudioSupportAccessEvent" },
      { kind: "index", name: "StudioSupportAccessSession_tokenHash_key" },
      { kind: "index", name: "StudioSupportAccessEvent_actorUserId_createdAt_idx" },
      { kind: "constraint", name: "StudioSupportAccessSession_actorUserId_fkey" },
      { kind: "constraint", name: "StudioSupportAccessSession_studioId_fkey" },
      { kind: "constraint", name: "StudioSupportAccessEvent_sessionId_fkey" },
      { kind: "constraint", name: "StudioSupportAccessSession_tokenHash_check" },
      { kind: "constraint", name: "StudioSupportAccessSession_expiry_check" },
    ],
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
    sqlFile: "prisma/sql/add_membership_billing_attempt_ledger.sql",
    required: false,
    pendingReason: "Apply the additive membership billing-attempt ledger before deploying or enabling the new dunning worker.",
    probes: [
      { kind: "enum", name: "MembershipBillingAttemptStatus" },
      { kind: "enum", name: "MembershipFailureBucket" },
      { kind: "enum", name: "MembershipRetryDecision" },
      { kind: "table", table: "MembershipBillingAttempt" },
      { kind: "column", table: "MembershipBillingAttempt", column: "attemptNumber" },
      { kind: "column", table: "MembershipBillingAttempt", column: "retryDecision" },
      { kind: "constraint", name: "MembershipBillingAttempt_attemptNumber_check" },
      { kind: "validatedConstraint", name: "MembershipBillingAttempt_studioId_fkey" },
      { kind: "validatedConstraint", name: "MembershipBillingAttempt_clientId_fkey" },
      { kind: "validatedConstraint", name: "MembershipBillingAttempt_clientBookingPlanId_fkey" },
      { kind: "validatedConstraint", name: "MembershipBillingAttempt_paymentId_fkey" },
      { kind: "index", name: "MembershipBillingAttempt_plan_period_attempt_key" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_provider_agnostic_payments.sql",
    required: false,
    pendingReason:
      "Apply the additive provider-payment foundation before enabling provider-neutral account connection, routing, charging, recurring billing, refunds, or webhooks.",
    probes: [
      { kind: "enum", name: "PaymentProvider" },
      { kind: "enumValue", name: "PaymentProvider", value: "STRIPE" },
      { kind: "enumValue", name: "PaymentProvider", value: "RYFT" },
      { kind: "enumValue", name: "PaymentProvider", value: "REVOLUT" },
      { kind: "enumValue", name: "PaymentProvider", value: "MOLLIE" },
      { kind: "enumValue", name: "PaymentProvider", value: "SQUARE" },
      { kind: "enumValue", name: "PaymentProvider", value: "PAYPAL_BRAINTREE" },
      { kind: "enumValue", name: "PaymentProvider", value: "CHECKOUT_COM" },
      { kind: "enumValue", name: "PaymentProvider", value: "ADYEN" },
      { kind: "enumValue", name: "PaymentProvider", value: "WORLDPAY" },
      { kind: "enumValue", name: "PaymentProvider", value: "SUMUP" },
      { kind: "enumValue", name: "PaymentOrigin", value: "CREDIT_PURCHASE" },
      { kind: "enumValue", name: "PaymentOrigin", value: "MEMBERSHIP" },
      { kind: "enumValue", name: "PaymentOrigin", value: "VAULT" },
      { kind: "enumValue", name: "PaymentOrigin", value: "MANUAL" },
      { kind: "enum", name: "PaymentProviderEnvironment" },
      { kind: "enum", name: "PaymentProviderCapability" },
      { kind: "enum", name: "PaymentRoutePurpose" },
      { kind: "enum", name: "PaymentOperationStatus" },
      { kind: "enum", name: "PaymentDisputeStatus" },
      { kind: "enum", name: "ProviderWebhookEventStatus" },
      { kind: "table", table: "PaymentProviderAccount" },
      { kind: "table", table: "PaymentProviderCredentialVersion" },
      { kind: "table", table: "PaymentProviderAccountCapability" },
      { kind: "table", table: "PaymentRoute" },
      { kind: "table", table: "ProviderCustomer" },
      { kind: "table", table: "ProviderPaymentMethod" },
      { kind: "table", table: "StoredPaymentMandate" },
      { kind: "table", table: "ProviderBillingAgreement" },
      { kind: "table", table: "PaymentOperation" },
      { kind: "table", table: "PaymentOperationAttempt" },
      { kind: "table", table: "PaymentDispute" },
      { kind: "table", table: "ProviderWebhookEndpoint" },
      { kind: "table", table: "ProviderWebhookEvent" },
      { kind: "column", table: "Payment", column: "amountMinor" },
      { kind: "column", table: "Payment", column: "provider" },
      { kind: "column", table: "Payment", column: "providerAccountId" },
      { kind: "column", table: "Payment", column: "paymentRouteId" },
      { kind: "column", table: "PaymentRefund", column: "provider" },
      { kind: "column", table: "PaymentRefund", column: "providerAccountId" },
      { kind: "column", table: "MembershipBillingAttempt", column: "paymentOperationId" },
      { kind: "column", table: "MembershipBillingAttempt", column: "providerBillingAgreementId" },
      { kind: "constraint", name: "PaymentRoute_scope_check" },
      { kind: "validatedConstraint", name: "PaymentRoute_scope_check" },
      { kind: "constraint", name: "ProviderBillingAgreement_one_parent_check" },
      { kind: "validatedConstraint", name: "ProviderBillingAgreement_one_parent_check" },
      { kind: "constraint", name: "PaymentOperation_request_check" },
      { kind: "validatedConstraint", name: "PaymentOperation_request_check" },
      { kind: "constraint", name: "PaymentOperationAttempt_attemptNumber_check" },
      { kind: "validatedConstraint", name: "PaymentOperationAttempt_attemptNumber_check" },
      { kind: "constraint", name: "PaymentDispute_shape_check" },
      { kind: "validatedConstraint", name: "PaymentDispute_shape_check" },
      { kind: "validatedConstraint", name: "PaymentDispute_providerAccountId_fkey" },
      { kind: "validatedConstraint", name: "PaymentDispute_studioId_fkey" },
      { kind: "validatedConstraint", name: "PaymentDispute_paymentId_fkey" },
      { kind: "validatedConstraint", name: "Payment_provider_currency_check" },
      { kind: "validatedConstraint", name: "PaymentRefund_provider_money_check" },
      { kind: "constraint", name: "PaymentProviderCredentialVersion_shape_check" },
      { kind: "validatedConstraint", name: "PaymentProviderCredentialVersion_shape_check" },
      { kind: "validatedConstraint", name: "Payment_providerAccountId_fkey" },
      { kind: "validatedConstraint", name: "PaymentRefund_providerAccountId_fkey" },
      { kind: "validatedConstraint", name: "MembershipBillingAttempt_paymentOperationId_fkey" },
      { kind: "index", name: "PaymentRoute_one_active_exact_scope_key" },
      { kind: "index", name: "ProviderBillingAgreement_clientBookingPlan_one_active_key" },
      { kind: "index", name: "ProviderBillingAgreement_vaultSubscriber_one_active_key" },
      { kind: "index", name: "ProviderBillingAgreement_vaultBundleSubscription_one_active_key" },
      { kind: "index", name: "PaymentOperation_providerAccountId_operationKey_key" },
      { kind: "index", name: "PaymentOperation_studioId_operationKey_key" },
      { kind: "index", name: "PaymentDispute_providerAccountId_providerDisputeId_key" },
      { kind: "index", name: "ProviderWebhookEvent_endpointId_providerEventId_key" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_booking_payment_settlement_plan.sql",
    probes: [
      { kind: "column", table: "Payment", column: "bookingSettlementPlan" },
      { kind: "column", table: "Payment", column: "bookingSettlementPlanHash" },
      {
        kind: "validatedConstraint",
        name: "Payment_bookingSettlementPlan_pair_check",
      },
      {
        kind: "constraintDefinitionIncludes",
        name: "Payment_bookingSettlementPlan_pair_check",
        fragment: '"bookingSettlementPlanHash" IS NOT NULL',
      },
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
    sqlFile: "prisma/sql/add_promotions_and_discount_codes.sql",
    probes: [
      { kind: "enum", name: "PromotionDiscountType" },
      { kind: "enum", name: "PromotionPurchaseType" },
      { kind: "enum", name: "PromotionRedemptionStatus" },
      { kind: "table", table: "Promotion" },
      { kind: "table", table: "PromotionRedemption" },
      { kind: "column", table: "Campaign", column: "promotionId" },
      { kind: "column", table: "Payment", column: "subtotalAmount" },
      { kind: "column", table: "Payment", column: "discountAmount" },
      { kind: "index", name: "Promotion_studioId_normalizedCode_key" },
      { kind: "index", name: "PromotionRedemption_reservationKey_key" },
      { kind: "index", name: "PromotionRedemption_paymentId_key" },
      { kind: "constraint", name: "Promotion_discount_shape_check" },
      { kind: "constraint", name: "PromotionRedemption_paymentId_fkey" },
      { kind: "constraint", name: "Campaign_promotionId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_feature_settings.sql",
    probes: [
      { kind: "table", table: "StudioFeatureSetting" },
      { kind: "index", name: "StudioFeatureSetting_studioId_key_key" },
      { kind: "index", name: "StudioFeatureSetting_studioId_idx" },
      { kind: "constraint", name: "StudioFeatureSetting_studioId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_inbox_follow_up.sql",
    probes: [
      { kind: "table", table: "InboxConversation" },
      { kind: "table", table: "InboxConversationNote" },
      { kind: "index", name: "InboxConversation_studioId_clientId_key" },
      { kind: "index", name: "InboxConversation_studioId_updatedAt_idx" },
      { kind: "index", name: "InboxConversation_studioId_assignedToUserId_idx" },
      { kind: "index", name: "InboxConversationNote_studioId_clientId_createdAt_idx" },
      { kind: "index", name: "InboxConversationNote_studioId_createdAt_idx" },
      { kind: "constraint", name: "InboxConversation_studioId_fkey" },
      { kind: "constraint", name: "InboxConversation_clientId_fkey" },
      { kind: "constraint", name: "InboxConversation_status_check" },
      { kind: "constraint", name: "InboxConversationNote_studioId_fkey" },
      { kind: "constraint", name: "InboxConversationNote_clientId_fkey" },
      { kind: "constraint", name: "InboxConversationNote_kind_check" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_text_messages.sql",
    probes: [
      { kind: "column", table: "StudioSmsConfig", column: "accountLabel" },
      { kind: "column", table: "StudioSmsConfig", column: "lastTestSid" },
      { kind: "table", table: "StudioTextMessage" },
      { kind: "index", name: "StudioTextMessage_providerSid_key" },
      { kind: "index", name: "StudioTextMessage_studioId_dedupeKey_key" },
      { kind: "index", name: "StudioTextMessage_studioId_createdAt_idx" },
      { kind: "constraint", name: "StudioTextMessage_studioId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_special_offers_and_free_voucher_option.sql",
    probes: [
      { kind: "enum", name: "SpecialOfferAudience" },
      { kind: "column", table: "Promotion", column: "releaseOnFreeCancel" },
      { kind: "table", table: "SpecialOffer" },
      { kind: "table", table: "SpecialOfferRedemption" },
      { kind: "table", table: "SpecialOfferRecipient" },
      { kind: "index", name: "SpecialOffer_linkToken_key" },
      { kind: "index", name: "SpecialOfferRedemption_reservationKey_key" },
      { kind: "index", name: "SpecialOfferRedemption_paymentId_key" },
      { kind: "index", name: "SpecialOfferRecipient_offerId_clientId_key" },
      { kind: "constraint", name: "SpecialOffer_studioId_fkey" },
      { kind: "constraint", name: "SpecialOfferRedemption_offerId_fkey" },
      { kind: "constraint", name: "SpecialOfferRedemption_paymentId_fkey" },
      { kind: "constraint", name: "SpecialOfferRedemption_clientId_fkey" },
      { kind: "constraint", name: "SpecialOfferRedemption_studioId_fkey" },
      { kind: "constraint", name: "SpecialOfferRecipient_offerId_fkey" },
      { kind: "constraint", name: "SpecialOfferRecipient_clientId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_payment_receipts.sql",
    probes: [
      { kind: "table", table: "PaymentReceipt" },
      { kind: "index", name: "PaymentReceipt_paymentId_key" },
      { kind: "index", name: "PaymentReceipt_studioId_createdAt_idx" },
      { kind: "index", name: "PaymentReceipt_clientId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_qr_codes.sql",
    probes: [
      { kind: "enum", name: "QrCodeDestination" },
      { kind: "table", table: "QrCode" },
      { kind: "table", table: "QrCodeScan" },
      { kind: "table", table: "QrCodeSignup" },
      { kind: "index", name: "QrCode_shortCode_key" },
      { kind: "index", name: "QrCodeSignup_clientId_key" },
      { kind: "constraint", name: "QrCode_studioId_fkey" },
      { kind: "constraint", name: "QrCodeScan_qrCodeId_fkey" },
      { kind: "constraint", name: "QrCodeSignup_qrCodeId_fkey" },
      { kind: "constraint", name: "QrCodeSignup_clientId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_refer_a_friend.sql",
    probes: [
      { kind: "enum", name: "ReferralRewardType" },
      { kind: "enum", name: "ReferralQualifyOn" },
      { kind: "enum", name: "ClientReferralStatus" },
      { kind: "table", table: "StudioReferralProgram" },
      { kind: "table", table: "ClientReferralLink" },
      { kind: "table", table: "ClientReferral" },
      { kind: "table", table: "ClientReferralReward" },
      { kind: "index", name: "StudioReferralProgram_studioId_key" },
      { kind: "index", name: "ClientReferralLink_code_key" },
      { kind: "index", name: "ClientReferralLink_clientId_key" },
      { kind: "index", name: "ClientReferral_referredClientId_key" },
      { kind: "index", name: "ClientReferralReward_promotionId_key" },
      { kind: "constraint", name: "StudioReferralProgram_studioId_fkey" },
      { kind: "constraint", name: "ClientReferralLink_clientId_fkey" },
      { kind: "constraint", name: "ClientReferralReward_promotionId_fkey" },
      { kind: "constraint", name: "ClientReferral_referrerClientId_fkey" },
      { kind: "constraint", name: "ClientReferral_referredClientId_fkey" },
      { kind: "constraint", name: "ClientReferral_rewardId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/allow_free_class_codes.sql",
    probes: [
      {
        kind: "constraintDefinitionIncludes",
        name: "Promotion_discount_shape_check",
        fragment: '"percentOff" <= (100)',
      },
      {
        kind: "constraintDefinitionIncludes",
        name: "PromotionRedemption_amounts_check",
        fragment: '"discountAmountMinor" <= "subtotalMinor"',
      },
    ],
  },
  {
    sqlFile: "prisma/sql/add_unlimited_offers_for_referrals.sql",
    probes: [
      { kind: "column", table: "SpecialOffer", column: "unlimited" },
      { kind: "column", table: "StudioReferralProgram", column: "friendOfferId" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_class_type_and_location_photos.sql",
    probes: [
      { kind: "column", table: "ClassType", column: "imageUrl" },
      { kind: "column", table: "Location", column: "imageUrl" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_special_offer_new_clients_only.sql",
    probes: [{ kind: "column", table: "SpecialOffer", column: "newClientsOnly" }],
  },
  {
    sqlFile: "prisma/sql/add_referral_tiers_split_test.sql",
    probes: [
      { kind: "table", table: "StudioReferralRewardOptions" },
      { kind: "table", table: "ClientReferralVersion" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_referral_extra_reward.sql",
    probes: [
      { kind: "table", table: "ClientReferralExtraReward" },
      { kind: "index", name: "ClientReferralExtraReward_referralId_key" },
      { kind: "index", name: "ClientReferralExtraReward_rewardId_key" },
      { kind: "constraint", name: "ClientReferralExtraReward_referralId_fkey" },
      { kind: "constraint", name: "ClientReferralExtraReward_rewardId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_announcements.sql",
    probes: [
      { kind: "table", table: "StudioAnnouncement" },
      { kind: "index", name: "StudioAnnouncement_studioId_createdAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_instagram_story_backgrounds.sql",
    probes: [
      { kind: "table", table: "InstagramStoryBackgroundSettings" },
      { kind: "table", table: "InstagramStoryBackgroundPhoto" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_instagram_login_ids.sql",
    probes: [
      { kind: "table", table: "InstagramLoginId" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_accountancy.sql",
    probes: [
      { kind: "enum", name: "AccountingCostCategory" },
      { kind: "enum", name: "AccountingPaymentMethod" },
      { kind: "enum", name: "AccountingFrequency" },
      { kind: "enum", name: "AccountingReceiptReadStatus" },
      { kind: "enum", name: "StaffPayType" },
      { kind: "enum", name: "StaffTimeKind" },
      { kind: "table", table: "AccountingRecurringCost" },
      { kind: "table", table: "AccountingExpense" },
      { kind: "table", table: "AccountingReceipt" },
      { kind: "table", table: "StaffWageProfile" },
      { kind: "table", table: "StaffTimeEntry" },
      { kind: "table", table: "AccountantSettings" },
      { kind: "table", table: "AccountantMonthlySend" },
      { kind: "index", name: "AccountingExpense_receiptId_key" },
      { kind: "index", name: "StaffWageProfile_studioId_teacherId_key" },
      { kind: "constraint", name: "AccountingExpense_receiptId_fkey" },
      { kind: "constraint", name: "StaffTimeEntry_profileId_fkey" },
      { kind: "constraint", name: "AccountantSettings_studioId_fkey" },
      { kind: "constraint", name: "AccountantSettings_sendDay_check" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_login_attempt_limits.sql",
    probes: [
      { kind: "table", table: "LoginAttemptBucket" },
      { kind: "index", name: "LoginAttemptBucket_resetAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_instagram_auto_stories.sql",
    probes: [
      { kind: "table", table: "InstagramStorySettings" },
      { kind: "table", table: "InstagramStoryRule" },
      { kind: "table", table: "InstagramStoryPost" },
      { kind: "table", table: "InstagramStoryReply" },
      { kind: "index", name: "InstagramStorySettings_studioId_key" },
      { kind: "index", name: "InstagramStoryPost_shortCode_key" },
      { kind: "index", name: "InstagramStoryReply_postId_platformUserId_key" },
      { kind: "constraint", name: "InstagramStoryReply_postId_fkey" },
    ],
  },
  {
    // Replaces the first file's unique InstagramStoryPost_classSessionId_key with a plain index.
    sqlFile: "prisma/sql/add_instagram_multi_class_stories.sql",
    probes: [
      { kind: "column", table: "InstagramStorySettings", column: "classesPerStory" },
      { kind: "column", table: "InstagramStoryPost", column: "classSessionIds" },
      { kind: "column", table: "InstagramStoryPost", column: "source" },
      { kind: "column", table: "InstagramStoryPost", column: "createdById" },
      { kind: "index", name: "InstagramStoryPost_classSessionId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_ads_content_library.sql",
    probes: [
      { kind: "table", table: "AdClip" },
      { kind: "table", table: "AdPlanRun" },
      { kind: "table", table: "AdEditPlan" },
      { kind: "index", name: "AdClip_storageBucket_storagePath_key" },
      { kind: "index", name: "AdEditPlan_runId_idx" },
      { kind: "constraint", name: "AdEditPlan_runId_fkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_breeze_reader.sql",
    probes: [
      { kind: "constraint", name: "reader_login_only_row_check" },
      { kind: "constraint", name: "ticket_pkey" },
      { kind: "constraint", name: "scope_pkey" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_breeze_views_full.sql",
    probes: [
      { kind: "view", name: "breeze.gift_vouchers" },
      { kind: "view", name: "breeze.credit_ledger" },
      { kind: "view", name: "breeze.discount_codes" },
      { kind: "view", name: "breeze.vault_reviews" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_studio_assistant.sql",
    probes: [
      { kind: "table", table: "StudioAssistantRun" },
      { kind: "table", table: "StudioAssistantReport" },
      { kind: "table", table: "StudioAssistantAction" },
      { kind: "table", table: "StudioAssistantMemory" },
      { kind: "index", name: "StudioAssistantMemory_studioId_term_key" },
      { kind: "index", name: "StudioAssistantAction_studioId_conversationId_status_idx" },
      { kind: "index", name: "StudioAssistantReport_studioId_createdAt_idx" },
      { kind: "index", name: "StudioAssistantRun_studioId_createdAt_idx" },
      { kind: "index", name: "StudioAssistantRun_studioId_userId_conversationId_createdAt_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_vault_video_mux.sql",
    probes: [
      { kind: "column", table: "VaultLesson", column: "muxAssetId" },
      { kind: "column", table: "VaultLesson", column: "muxPlaybackId" },
      { kind: "column", table: "VaultLesson", column: "muxStatus" },
      { kind: "column", table: "VaultLesson", column: "muxSourceUrl" },
      { kind: "column", table: "VaultLesson", column: "muxCheckedAt" },
      { kind: "index", name: "VaultLesson_muxStatus_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_vault_video_watch_percent.sql",
    probes: [
      { kind: "column", table: "VaultProgress", column: "watchedPercent" },
      { kind: "index", name: "VaultProgress_lessonId_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_fill_quiet_classes_automation.sql",
    probes: [
      { kind: "enumValue", name: "AutomationTrigger", value: "FILL_QUIET_CLASSES" },
      { kind: "column", table: "Automation", column: "fillClassSettings" },
      { kind: "index", name: "AutomationJob_classSessionId_trigger_idx" },
    ],
  },
  {
    sqlFile: "prisma/sql/add_membership_arrangements.sql",
    probes: [
      { kind: "enum", name: "MembershipArrangementStatus" },
      { kind: "enum", name: "MembershipArrangementAction" },
      { kind: "enum", name: "MembershipArrangementCreditMode" },
      { kind: "table", table: "MembershipArrangement" },
      { kind: "column", table: "MembershipArrangement", column: "oldBillingConfirmedStopped" },
      { kind: "index", name: "MembershipArrangement_tokenHash_key" },
      { kind: "index", name: "MembershipArrangement_paymentId_key" },
      { kind: "index", name: "MembershipArrangement_one_open_client_key" },
      { kind: "constraint", name: "MembershipArrangement_amounts_check" },
      { kind: "constraint", name: "MembershipArrangement_action_amounts_check" },
      { kind: "constraint", name: "MembershipArrangement_interval_check" },
      { kind: "constraint", name: "MembershipArrangement_studioId_fkey" },
      { kind: "constraint", name: "MembershipArrangement_clientId_fkey" },
      { kind: "constraint", name: "MembershipArrangement_paymentId_fkey" },
    ],
  },
]

const flaggedGrantTables = [
  "PublicApiKey",
  "AccountingRecurringCost",
  "AccountingExpense",
  "AccountingReceipt",
  "StaffWageProfile",
  "StaffTimeEntry",
  "AccountantSettings",
  "AccountantMonthlySend",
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
  "MembershipBillingAttempt",
  "PaymentProviderAccount",
  "PaymentProviderCredentialVersion",
  "PaymentProviderAccountCapability",
  "PaymentRoute",
  "ProviderCustomer",
  "ProviderPaymentMethod",
  "StoredPaymentMandate",
  "ProviderBillingAgreement",
  "PaymentOperation",
  "PaymentOperationAttempt",
  "PaymentDispute",
  "ProviderWebhookEndpoint",
  "ProviderWebhookEvent",
  "CampaignDelivery",
  "CampaignExclusionTarget",
  "Promotion",
  "PromotionRedemption",
  "MembershipArrangement",
  "StudioSupportAccessSession",
  "StudioSupportAccessEvent",
  "StudioFeatureSetting",
  "InboxConversation",
  "InboxConversationNote",
  "StudioTextMessage",
  "SpecialOffer",
  "SpecialOfferRedemption",
  "SpecialOfferRecipient",
  "PaymentReceipt",
]

function describeProbe(probe: Probe) {
  if (probe.kind === "table") return `table ${probe.table}`
  if (probe.kind === "view") return `view ${probe.name}`
  if (probe.kind === "column") return `column ${probe.table}.${probe.column}`
  if (probe.kind === "enum") return `enum ${probe.name}`
  if (probe.kind === "enumValue") return `enum value ${probe.name}.${probe.value}`
  if (probe.kind === "index") return `index ${probe.name}`
  if (probe.kind === "validatedConstraint") return `validated constraint ${probe.name}`
  if (probe.kind === "constraintDefinitionIncludes") {
    return `constraint ${probe.name} containing ${probe.fragment}`
  }
  return `constraint ${probe.name}`
}

async function probeExists(probe: Probe) {
  if (probe.kind === "view") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass(${probe.name}) IS NOT NULL AS ok`
    return rows[0]?.ok === true
  }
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

  if (probe.kind === "validatedConstraint") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = ${probe.name}
          AND convalidated
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  if (probe.kind === "constraintDefinitionIncludes") {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = ${probe.name}
          AND position(${probe.fragment} IN pg_get_constraintdef(oid)) > 0
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
    SELECT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = ${probe.name}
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
