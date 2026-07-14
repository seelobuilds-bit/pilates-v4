#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const args = new Set(process.argv.slice(2))
const allowBlocked = args.has("--allow-blocked") || args.has("--report")

function loadEnvFile(filePath) {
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

const checks = [
  {
    name: "Core app/session",
    env: [["NEXTAUTH_URL"], ["NEXTAUTH_SECRET"], ["JWT_SECRET"], ["DATABASE_URL", "DIRECT_URL"]],
    evidence: [
      ["QA_AUTH_ROLE_USERS_READY", "HQ, owner, teacher, client, public, and demo accounts are seeded and testable"],
    ],
  },
  {
    name: "SQL/RLS target",
    env: [["SQL_RLS_DATABASE_URL", "DIRECT_URL", "DATABASE_URL"]],
    evidence: [
      ["QA_STAGING_SQL_RLS_VERIFIED", "pnpm db:verify:sql-rls passed against the staging database"],
      ["QA_PROD_SQL_RLS_VERIFIED", "pnpm db:verify:sql-rls passed against the production database"],
    ],
  },
  {
    name: "Stripe payments",
    env: [["STRIPE_SECRET_KEY"], ["NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"], ["STRIPE_WEBHOOK_SECRET"]],
    evidence: [
      ["QA_STRIPE_WEBHOOK_DEPLOYED", "staging Stripe webhook URL is deployed and subscribed to required events"],
      ["QA_STRIPE_CONNECTED_ACCOUNTS", "two real connected test accounts are configured by location/currency"],
      ["QA_STRIPE_REFUND_RECONCILED", "success, failure, subscription, and refund webhooks reconciled on staging"],
    ],
  },
  {
    name: "Ryft payments",
    env: [
      ["RYFT_SECRET_KEY"],
      ["NEXT_PUBLIC_RYFT_PUBLIC_KEY"],
      ["RYFT_WEBHOOK_SECRET"],
      ["RYFT_ENVIRONMENT"],
    ],
    optionalEnv: [["RYFT_WEBHOOK_SECRET_PREVIOUS"], ["RYFT_STUDIO_IDS", "RYFT_STUDIO_SUBDOMAINS"]],
    evidence: [
      ["QA_RYFT_HOSTED_SUBACCOUNTS", "UK/GBP and Ireland/EUR hosted Sub-Accounts are onboarded and account routing is verified"],
      ["QA_RYFT_WEBHOOK_DEPLOYED", "the Ryft webhook is deployed, signature verified, and subscribed to payment/account/refund/payout/dispute events"],
      ["QA_RYFT_PAYMENT_MATRIX_VERIFIED", "card, 3DS, wallet, saved-card, recurring, refund, and reconciliation scenarios passed in Ryft sandbox"],
      ["QA_RYFT_NO_DOUBLE_CHARGE_VERIFIED", "ambiguous timeouts, duplicate workers, and webhook replay cannot produce duplicate value or charges"],
      ["QA_RYFT_IOS_DEVICE_VERIFIED", "Ryft Drop-In card, Apple Pay, cancellation, failure, and 3DS were verified on a physical iPhone"],
    ],
  },
  {
    name: "Resend email",
    env: [["RESEND_API_KEY"], ["RESEND_WEBHOOK_SECRET"]],
    optionalEnv: [["FALLBACK_EMAIL_DOMAIN"]],
    evidence: [
      ["QA_RESEND_DOMAIN_VERIFIED", "staging notify/custom domain and inbound route are verified"],
      ["QA_RESEND_DELIVERY_VERIFIED", "form, marketing, receipt, signed-copy, and reply delivery are verified"],
    ],
  },
  {
    name: "Twilio SMS",
    env: [["TWILIO_ACCOUNT_SID"], ["TWILIO_AUTH_TOKEN"], ["TWILIO_PHONE_NUMBER"]],
    optionalEnv: [["TWILIO_APP_SID"], ["TWILIO_API_KEY"], ["TWILIO_API_SECRET"]],
    evidence: [
      ["QA_TWILIO_WEBHOOK_DEPLOYED", "inbound SMS webhook is deployed with signature verification"],
      ["QA_TWILIO_SEND_REPLY_VERIFIED", "send, STOP reply, waitlist, and cancellation SMS paths are verified"],
    ],
  },
  {
    name: "Supabase evidence storage",
    env: [["SUPABASE_URL"], ["SUPABASE_SERVICE_ROLE_KEY"], ["SUPABASE_STORAGE_BUCKET"]],
    optionalEnv: [["SUPABASE_PRIVATE_STORAGE_BUCKET"]],
    evidence: [
      ["QA_SUPABASE_PRIVATE_BUCKET_VERIFIED", "private signed-form PDF bucket and storage policies are verified"],
      ["QA_FORM_EVIDENCE_ARTIFACT_VERIFIED", "signed PDF upload, resend, export, and hash verification are checked"],
    ],
  },
  {
    name: "Automation/cron",
    env: [["CRON_SECRET"], ["AUTOMATION_WORKER_SECRET"]],
    optionalEnv: [["QSTASH_TOKEN"], ["AUTOMATION_BASE_URL"]],
    evidence: [
      ["QA_AUTOMATION_SCHEDULER_CONFIGURED", "scheduler target, headers, retries, and monitoring are configured"],
      ["QA_AUTOMATION_REPLY_STOP_VERIFIED", "real reply and booking events stop future automation jobs"],
    ],
  },
  {
    name: "Instagram social",
    env: [
      ["SOCIAL_OAUTH_STATE_SECRET", "NEXTAUTH_SECRET"],
      ["SOCIAL_INSTAGRAM_CLIENT_ID", "SOCIAL_INSTAGRAM_APP_ID"],
      ["SOCIAL_INSTAGRAM_CLIENT_SECRET", "SOCIAL_INSTAGRAM_APP_SECRET"],
      ["SOCIAL_INSTAGRAM_WEBHOOK_VERIFY_TOKEN"],
    ],
    optionalEnv: [["SOCIAL_INSTAGRAM_REDIRECT_URI"], ["SOCIAL_INSTAGRAM_SCOPES"]],
    evidence: [
      ["QA_INSTAGRAM_OAUTH_VERIFIED", "studio and teacher Instagram OAuth flows are verified"],
      ["QA_INSTAGRAM_WEBHOOKS_VERIFIED", "Instagram webhooks, auto-DM, AI replies, and failures are verified"],
    ],
  },
  {
    name: "TikTok social/shop",
    env: [["SOCIAL_TIKTOK_CLIENT_KEY"], ["SOCIAL_TIKTOK_CLIENT_SECRET"]],
    optionalEnv: [["SOCIAL_TIKTOK_SEND_MESSAGE_URL"], ["SOCIAL_TIKTOK_SEND_MESSAGE_TOKEN"]],
    evidence: [
      ["QA_TIKTOK_OAUTH_VERIFIED", "studio and teacher TikTok OAuth flows are verified"],
      ["QA_TIKTOK_WEBHOOKS_VERIFIED", "TikTok webhooks, messaging assumptions, and failure paths are verified"],
      ["QA_TIKTOK_SHOP_VERIFIED", "TikTok Shop connection, affiliate, sync, order, and import assumptions are verified"],
    ],
  },
  {
    name: "Expo/mobile",
    env: [
      ["EXPO_PUSH_ACCESS_TOKEN"],
      ["EXPO_PROJECT_ID"],
      ["EXPO_PUBLIC_API_BASE_URL"],
      ["EXPO_PUBLIC_STUDIO_SUBDOMAIN"],
      ["IOS_BUNDLE_IDENTIFIER"],
      ["ANDROID_PACKAGE"],
    ],
    evidence: [
      ["QA_EAS_IOS_PREVIEW_BUILT", "EAS iOS preview build completed"],
      ["QA_EAS_ANDROID_PREVIEW_BUILT", "EAS Android preview build completed"],
      ["QA_EXPO_PUSH_DEVICE_VERIFIED", "Expo push delivery and tap routing are verified on physical devices"],
    ],
  },
  {
    name: "Native iOS/private release",
    env: [["IOS_BUNDLE_IDENTIFIER"]],
    evidence: [
      ["QA_SWIFT_SIMULATOR_VERIFIED", "Swift simulator build/run is verified"],
      ["QA_SWIFT_PHYSICAL_DEVICE_VERIFIED", "Swift app is verified on a physical iPhone"],
      ["QA_APPLE_PRIVATE_DISTRIBUTION_READY", "Apple private distribution/TestFlight setup is ready"],
      ["QA_GOOGLE_PRIVATE_DISTRIBUTION_READY", "Google private distribution setup is ready"],
    ],
  },
  {
    name: "Authenticated staging QA",
    env: [
      ["TEST_BASE_URL"],
      ["TEST_OWNER_COOKIE", "TEST_OWNER_EMAIL"],
      ["TEST_TEACHER_COOKIE", "TEST_TEACHER_EMAIL"],
      ["TEST_MOBILE_STUDIO_SUBDOMAIN", "EXPO_PUBLIC_STUDIO_SUBDOMAIN"],
    ],
    evidence: [
      ["QA_STAGING_BROWSER_ROLES_VERIFIED", "HQ, owner, teacher, client, public booking, demo, mobile web, and embed role QA passed"],
      ["QA_STAGING_PROVIDER_SMOKE_VERIFIED", "provider-backed booking, forms, store, marketing, inbox, reports, and mobile bootstrap smoke passed"],
    ],
  },
  {
    name: "Production smoke readiness",
    env: [["PRODUCTION_BASE_URL"]],
    evidence: [
      ["QA_PROD_SQL_RLS_VERIFIED", "production SQL/RLS verifier passed"],
      ["QA_PRODUCTION_SMOKE_APPROVED", "explicit approval exists to run production smoke"],
      ["QA_PRODUCTION_24H_LOG_MONITORING_READY", "24h production log monitoring owner and process are ready"],
    ],
  },
]

function hasValue(key) {
  return typeof process.env[key] === "string" && process.env[key].trim().length > 0
}

function groupSatisfied(group) {
  return group.some(hasValue)
}

function missingEnvLabel(group) {
  return group.join(" or ")
}

function evidenceSatisfied(key) {
  return /^(1|true|yes|done|verified|pass|passed)$/i.test((process.env[key] || "").trim())
}

const rows = checks.map((check) => {
  const missingEnv = check.env.filter((group) => !groupSatisfied(group)).map(missingEnvLabel)
  const missingEvidence = check.evidence.filter(([key]) => !evidenceSatisfied(key))
  const missingOptionalEnv = (check.optionalEnv || []).filter((group) => !groupSatisfied(group)).map(missingEnvLabel)
  const status = missingEnv.length || missingEvidence.length ? "BLOCKED" : "PASS"

  return {
    name: check.name,
    status,
    missingEnv,
    missingEvidence,
    missingOptionalEnv,
  }
})

const blockedRows = rows.filter((row) => row.status === "BLOCKED")

console.log("Provider/device QA preflight")
console.log(`Mode: ${allowBlocked ? "report-only" : "strict"}`)
console.log("Secrets are checked for presence only; values are never printed.")
console.log("")

for (const row of rows) {
  console.log(`[${row.status}] ${row.name}`)
  if (row.missingEnv.length) {
    console.log(`  Missing env: ${row.missingEnv.join(", ")}`)
  }
  if (row.missingEvidence.length) {
    console.log("  Missing evidence:")
    for (const [key, label] of row.missingEvidence) {
      console.log(`    - ${key}: ${label}`)
    }
  }
  if (row.missingOptionalEnv.length) {
    console.log(`  Optional env not set: ${row.missingOptionalEnv.join(", ")}`)
  }
}

console.log("")
console.log(
  blockedRows.length
    ? `Blocked categories: ${blockedRows.length}/${rows.length}`
    : "All provider/device QA categories have required env and evidence flags.",
)

if (blockedRows.length && !allowBlocked) {
  console.error("Provider/device QA is not launch-ready. Rerun with --allow-blocked for a non-failing report.")
  process.exit(1)
}
