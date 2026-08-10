import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const route = readFileSync(
  join(
    process.cwd(),
    "src/app/api/payments/webhooks/[provider]/[accountId]/route.ts"
  ),
  "utf8"
)
const accountRoute = readFileSync(
  join(
    process.cwd(),
    "src/app/api/studio/payment-providers/accounts/[accountId]/webhook/route.ts"
  ),
  "utf8"
)

assert.match(route, /providerAccountId: accountId/)
assert.match(route, /providerAccount: \{ provider \}/)
assert.match(route, /status: \{ in: \["PENDING", "ACTIVE", "ROTATING"\] \}/)
assert.match(route, /selectProviderWebhookCredentialCandidates/)
assert.match(route, /candidate\.credentialVersionId/)
assert.match(route, /verifiedCandidate\.role === "CURRENT"/)
assert.match(route, /markProviderWebhookEndpointVerified/)
assert.match(
  route,
  /events\.every\([\s\S]*event\.webhookAccountVerified !== false[\s\S]*verifiedCandidate\.role === "CURRENT" && webhookAccountVerified/,
  "a merely signed but account-unbound event must not unlock webhook-dependent routes"
)
assert.match(route, /MAX_WEBHOOK_BYTES/)
assert.match(route, /verifyAndNormalizeWebhook/)
assert.match(route, /storeVerifiedProviderWebhookEvent/)
assert.match(
  route,
  /storeVerifiedProviderWebhookEvent[\s\S]*markProviderWebhookEndpointVerified/,
  "only a successfully verified and safely stored event may activate webhook readiness"
)
assert.match(route, /duplicates:/)
assert.match(route, /import \{ NextRequest, NextResponse \} from "next\/server"/)
assert.doesNotMatch(route, /\bafter\s*\(\s*async/)
assert.doesNotMatch(route, /processProviderWebhookInbox/)
assert.doesNotMatch(
  route,
  /processProviderWebhookInbox\(\{[\s\S]{0,120}limit:/,
  "request-time dispatch must not drain the unrelated global webhook backlog"
)
assert.match(
  route,
  /storeVerifiedProviderWebhookEvent[\s\S]*scheduled[\s\S]*provider-webhooks worker[\s\S]*return NextResponse\.json/,
  "verified events must be stored durably and acknowledged without starting request-time processing"
)
assert.match(
  route,
  /scheduled[\s\S]*provider-webhooks worker applies it idempotently outside this request/,
  "the webhook receiver must hand durable processing to the scheduled worker"
)
assert.doesNotMatch(route, /error instanceof Error[\s\S]*error\.message/)
assert.match(accountRoute, /requireOwnerStudioAccess/)
assert.match(accountRoute, /studioId: auth\.studioId/)
assert.match(accountRoute, /PAYMENT_PROVIDER_WEBHOOK_BASE_URL/)

console.log("provider webhook API logic passed")
