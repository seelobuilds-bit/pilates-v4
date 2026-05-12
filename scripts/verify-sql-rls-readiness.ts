import { PrismaClient } from "@prisma/client"

type Check = {
  label: string
  run: (prisma: PrismaClient) => Promise<boolean>
}

type SqlRequirement = {
  file: string
  purpose: string
  checks: Check[]
}

type CheckResult = {
  file: string
  purpose: string
  label: string
  ok: boolean
}

const prisma = new PrismaClient()

function boolFromRow(row: unknown): boolean {
  const value = Array.isArray(row) ? row[0]?.exists : null
  return value === true || value === "true"
}

async function exists(prismaClient: PrismaClient, sql: string): Promise<boolean> {
  const rows = await prismaClient.$queryRawUnsafe<Array<{ exists: boolean }>>(sql)
  return boolFromRow(rows)
}

function table(tableName: string): Check {
  return {
    label: `table public."${tableName}" exists`,
    run: (client) =>
      exists(
        client,
        `SELECT EXISTS (
          SELECT 1
          FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = '${tableName}'
        )`,
      ),
  }
}

function column(tableName: string, columnName: string): Check {
  return {
    label: `column public."${tableName}"."${columnName}" exists`,
    run: (client) =>
      exists(
        client,
        `SELECT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = '${tableName}'
            AND column_name = '${columnName}'
        )`,
      ),
  }
}

function enumType(typeName: string): Check {
  return {
    label: `enum type "${typeName}" exists`,
    run: (client) =>
      exists(
        client,
        `SELECT EXISTS (
          SELECT 1
          FROM pg_type
          WHERE typname = '${typeName}'
        )`,
      ),
  }
}

function index(indexName: string): Check {
  return {
    label: `index "${indexName}" exists`,
    run: (client) =>
      exists(
        client,
        `SELECT EXISTS (
          SELECT 1
          FROM pg_class
          WHERE relkind = 'i'
            AND relname = '${indexName}'
        )`,
      ),
  }
}

function constraint(constraintName: string): Check {
  return {
    label: `constraint "${constraintName}" exists`,
    run: (client) =>
      exists(
        client,
        `SELECT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = '${constraintName}'
        )`,
      ),
  }
}

const requirements: SqlRequirement[] = [
  {
    file: "prisma/sql/add_wave2_client_notes_and_cancellation_window.sql",
    purpose: "structured client notes and cancellation policy window",
    checks: [column("Studio", "nonRefundableCancellationHours"), table("ClientNote"), index("ClientNote_studioId_clientId_createdAt_idx")],
  },
  {
    file: "prisma/sql/add_wave3_booking_flow_config.sql",
    purpose: "booking flow configuration",
    checks: [column("StudioAppConfig", "bookingFlowConfig"), column("ClassType", "bookingFlowConfig")],
  },
  {
    file: "prisma/sql/add_wave4_growth_reviews.sql",
    purpose: "growth comments and teacher reviews",
    checks: [enumType("TeacherReviewStatus"), table("TeacherReview"), table("SocialTrainingModuleComment")],
  },
  {
    file: "prisma/sql/add_automation_jobs.sql",
    purpose: "automation job queue",
    checks: [enumType("AutomationJobStatus"), table("AutomationJob"), column("AutomationJob", "dispatchProviderMessageId")],
  },
  {
    file: "prisma/sql/add_studio_location_session_timezones.sql",
    purpose: "studio/location/session timezone rendering",
    checks: [column("Studio", "timezone"), column("Location", "timezone"), column("ClassSession", "timezone")],
  },
  {
    file: "prisma/sql/add_owner_social_event_registrations.sql",
    purpose: "owner social event registration attribution",
    checks: [column("SocialEventRegistration", "userId"), index("SocialEventRegistration_userId_createdAt_idx")],
  },
  {
    file: "prisma/sql/add_automation_segment_targeting.sql",
    purpose: "legacy single-segment automation targeting",
    checks: [column("Automation", "segmentId"), index("Automation_segmentId_idx")],
  },
  {
    file: "prisma/sql/add_multi_segment_targets.sql",
    purpose: "campaign and automation multi-segment targeting",
    checks: [table("CampaignSegmentTarget"), table("AutomationSegmentTarget")],
  },
  {
    file: "prisma/sql/add_waves5_6_7_foundation.sql",
    purpose: "Wave 5 class flows, Wave 6 commerce, Wave 7 forms foundation",
    checks: [
      enumType("PaymentOrigin"),
      enumType("PaymentCollectionMethod"),
      table("StudioServiceRequest"),
      table("StudioStoreConnection"),
      table("StudioStoreAffiliateLink"),
      table("ClientFormTemplate"),
      table("ClientFormSubmission"),
      column("Payment", "origin"),
      column("ClassFlowContent", "createdByTeacherId"),
      column("StudioAppConfig", "teacherClassFlowContributionEnabled"),
    ],
  },
  {
    file: "prisma/sql/add_store_custom_products_and_embed_offers.sql",
    purpose: "studio-created products and booking add-on offer flags",
    checks: [column("Product", "createdByStudioId"), column("StudioProduct", "showOnBookingEmbed"), column("StudioProduct", "bookingEmbedLabel")],
  },
  {
    file: "prisma/sql/add_wave6_7_forms_and_client_purchases.sql",
    purpose: "client form requests and attributed store purchases",
    checks: [enumType("ClientFormRequestStatus"), enumType("OrderFulfillmentMethod"), table("ClientFormRequest"), column("MerchOrder", "paymentId")],
  },
  {
    file: "prisma/sql/add_forms_contact_and_automation_links.sql",
    purpose: "form contact metadata and automation-linked form sending",
    checks: [column("ClientFormTemplate", "contactEmail"), column("Automation", "formTemplateId"), index("Automation_formTemplateId_idx")],
  },
  {
    file: "prisma/sql/add_forms_template_content.sql",
    purpose: "full waiver/contract template body content",
    checks: [column("ClientFormTemplate", "content")],
  },
  {
    file: "prisma/sql/add_wave7_form_snapshots_and_soft_delete.sql",
    purpose: "immutable form request snapshots and soft-deleted templates",
    checks: [column("ClientFormTemplate", "deletedAt"), column("ClientFormRequest", "snapshotSchemaJson"), column("ClientFormRequest", "signedUserAgent")],
  },
  {
    file: "prisma/sql/add_studio_feature_visibility_config.sql",
    purpose: "per-studio feature visibility",
    checks: [column("StudioAppConfig", "featureVisibilityConfig")],
  },
  {
    file: "prisma/sql/add_platform_feature_visibility_config.sql",
    purpose: "HQ global feature visibility",
    checks: [column("PlatformSetting", "featureVisibilityConfig")],
  },
  {
    file: "prisma/sql/add_social_flow_event_platform_event_id.sql",
    purpose: "social provider webhook deduplication",
    checks: [column("SocialMediaFlowEvent", "platformEventId")],
  },
  {
    file: "prisma/sql/add_multi_stripe_accounts.sql",
    purpose: "multi-location/currency connected Stripe accounts",
    checks: [
      column("Studio", "multiStripeAccountsEnabled"),
      enumType("StudioStripeAccountStatus"),
      table("StudioStripeAccount"),
      table("ClientStripeCustomer"),
      column("Payment", "stripeConnectedAccountId"),
      column("ClientBookingPlan", "stripeConnectedAccountId"),
      column("VaultSubscriber", "stripeConnectedAccountId"),
      constraint("StudioStripeAccount_studioId_fkey"),
    ],
  },
  {
    file: "prisma/sql/add_teacher_module_toggles.sql",
    purpose: "owner-controlled teacher inbox/report visibility",
    checks: [column("Studio", "teacherInboxEnabled"), column("Studio", "teacherReportsEnabled")],
  },
  {
    file: "prisma/sql/add_waitlist_notification_channels.sql",
    purpose: "waitlist email/SMS/chat notification channel controls",
    checks: [column("StudioAppConfig", "waitlistEmailEnabled"), column("StudioAppConfig", "waitlistSmsEnabled"), column("StudioAppConfig", "waitlistChatEnabled")],
  },
]

async function getRlsSummary() {
  const rows = await prisma.$queryRawUnsafe<Array<{ total: bigint; disabled: bigint }>>(
    `SELECT
      COUNT(*)::bigint AS total,
      COUNT(*) FILTER (WHERE c.relrowsecurity = false)::bigint AS disabled
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')`,
  )
  const row = rows[0]
  return {
    total: Number(row?.total ?? 0),
    disabled: Number(row?.disabled ?? 0),
  }
}

async function main() {
  const json = process.argv.includes("--json")
  const results: CheckResult[] = []

  for (const requirement of requirements) {
    for (const check of requirement.checks) {
      results.push({
        file: requirement.file,
        purpose: requirement.purpose,
        label: check.label,
        ok: await check.run(prisma),
      })
    }
  }

  const rls = await getRlsSummary()
  const failed = results.filter((result) => !result.ok)
  const ok = failed.length === 0 && rls.disabled === 0
  const summary = {
    ok,
    checkedSqlFiles: requirements.length,
    checkedExpectations: results.length,
    rls,
    failed,
    results,
  }

  if (json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    console.log(`SQL/RLS readiness verifier`)
    console.log(`- SQL files checked: ${summary.checkedSqlFiles}`)
    console.log(`- Schema expectations checked: ${summary.checkedExpectations}`)
    console.log(`- Public tables with RLS disabled: ${rls.disabled} of ${rls.total}`)

    if (failed.length > 0) {
      console.error("\nMissing schema expectations:")
      for (const result of failed) {
        console.error(`- ${result.file}: ${result.label}`)
      }
    }

    if (rls.disabled > 0) {
      console.error(`\nRLS verification failed: ${rls.disabled} public table(s) have RLS disabled.`)
    }

    if (ok) {
      console.log("\nPASS: required SQL expectations are present and all public tables have RLS enabled.")
    }
  }

  if (!ok) {
    process.exitCode = 1
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
