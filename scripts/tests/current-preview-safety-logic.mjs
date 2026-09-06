import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { STAGING_PROJECT_REF } from "../select-staging-ci-env.mjs"

// Fake credentials in real subprocesses; no network requests or real data.
const token = `fixture.${Buffer.from(JSON.stringify({ref:STAGING_PROJECT_REF,role:"service_role"})).toString("base64url")}.not-a-signature`
const safe = {
  VERCEL_ENV: "preview",
  CURRENT_QA_READ_ONLY: "true",
  DATABASE_URL: `postgresql://postgres:fixture@db.${STAGING_PROJECT_REF}.supabase.co/postgres`,
  DIRECT_URL: `postgresql://postgres:fixture@db.${STAGING_PROJECT_REF}.supabase.co/postgres`,
  SUPABASE_URL: `https://${STAGING_PROJECT_REF}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: token,
  INTERNAL_REBILLING_ENABLED: "false", INTERNAL_REBILLING_ALLOW_ALL_STUDIOS: "false",
  PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED: "false", PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED: "false",
  PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT: "SANDBOX", SOCIAL_MEDIA_MODE: "SIMULATED_BETA",
}
let cases = 0
function check(env, expected) {
  const result = spawnSync(process.execPath, ["scripts/verify-current-preview.mjs"], {env,encoding:"utf8",timeout:5000})
  assert.ifError(result.error)
  assert.equal(result.status, expected, result.stderr)
  assert.doesNotMatch(result.stdout + result.stderr, /not-a-signature|postgresql:\/\/|live-credential/)
  cases += 1
}
check(safe, 0)
check({...safe, SUPABASE_SERVICE_ROLE_KEY:""}, 0)
check({...safe, SUPABASE_SERVICE_ROLE_KEY:"", SUPABASE_URL:"https://other-project.supabase.co"}, 1)
check({...safe, CURRENT_QA_READ_ONLY:"false"}, 1)
check({...safe, CURRENT_QA_READ_ONLY:undefined}, 1)
check({}, 0)
check({...safe, SUPABASE_URL:"https://other-project.supabase.co"}, 1)
check({...safe, SUPABASE_SERVICE_ROLE_KEY:"missing-staging-key"}, 1)
for (const key of ["STRIPE_SECRET_KEY","STRIPE_BACKUP_SECRET_KEY","RESEND_API_KEY","QSTASH_TOKEN",
  "SOCIAL_INSTAGRAM_CLIENT_SECRET","SOCIAL_TRENDING_APIFY_TOKEN","PAYMENT_LIVE_PROVIDER_ALLOWLIST",
  "INTERNAL_REBILLING_ALLOWED_STUDIOS"]) check({...safe,[key]:"live-credential"}, 1)
for (const key of ["INTERNAL_REBILLING_ENABLED","INTERNAL_REBILLING_ALLOW_ALL_STUDIOS",
  "PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED","PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED"]) {
  check({...safe,[key]:"true"}, 1)
}
check({...safe,PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT:"LIVE"}, 1)
check({...safe,SOCIAL_MEDIA_MODE:"LIVE"}, 1)
check({...safe,SOCIAL_INSTAGRAM_MESSAGES_ENABLED:"1"}, 1)
console.log(`Current preview safety passed (${cases} real subprocess cases)`)
