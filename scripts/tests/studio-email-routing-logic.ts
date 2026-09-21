import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ModuleKind, ScriptTarget, transpileModule } from "typescript"

type ValidationResult<T> =
  | { success: true; value: T }
  | { success: false; error: string }

function loadPureModule<T>(source: string): T {
  const compiled = transpileModule(source, {
    compilerOptions: {
      module: ModuleKind.CommonJS,
      target: ScriptTarget.ES2020,
    },
  })
  const runtimeModule = { exports: {} as Record<string, unknown> }
  const evaluate = new Function("require", "module", "exports", compiled.outputText)
  evaluate(require, runtimeModule, runtimeModule.exports)
  return runtimeModule.exports as T
}

function assertValidationValue<T>(result: ValidationResult<T>, expected: T, message: string) {
  assert.equal(result.success, true, message)
  if (result.success) assert.deepEqual(result.value, expected, message)
}

function assertValidationError<T>(result: ValidationResult<T>, pattern: RegExp, message: string) {
  assert.equal(result.success, false, message)
  if (!result.success) assert.match(result.error, pattern, message)
}

const root = process.cwd()
const routingSource = readFileSync(join(root, "src/lib/studio-email-routing.ts"), "utf8")
const emailSource = readFileSync(join(root, "src/lib/email.ts"), "utf8")
const clientFormsSource = readFileSync(join(root, "src/lib/client-forms.ts"), "utf8")
const automationJobsSource = readFileSync(join(root, "src/lib/automation-jobs.ts"), "utf8")
const inboundEmailWebhookSource = readFileSync(join(root, "src/app/api/webhooks/email/inbound/route.ts"), "utf8")
const studioEmailConfigRoute = readFileSync(join(root, "src/app/api/studio/email-config/route.ts"), "utf8")
const hqEmailConfigRoute = readFileSync(join(root, "src/app/api/hq/studios/[studioId]/email-config/route.ts"), "utf8")
const campaignDeliveryRenderingSource = readFileSync(join(root, "src/lib/campaign-delivery-rendering.ts"), "utf8")
const outboundEventsSource = readFileSync(join(root, "src/lib/resend-outbound-events.ts"), "utf8")

const routingPureEnd = routingSource.indexOf("export async function getStudioEmailRouting")
assert.ok(routingPureEnd > 0, "studio email routing should keep its validation helpers separate from database lookup")
const routingPure = loadPureModule<{
  normalizeStudioEmailDomain(value: unknown): ValidationResult<string | null>
  normalizeStandaloneEmailAddress(value: unknown): ValidationResult<string | null>
  validateStudioEmailConfigInput(input: {
    fromName: unknown
    fromEmail: unknown
    replyToEmail: unknown
    domain: unknown
  }): ValidationResult<{
    fromName: string
    fromEmail: string | null
    replyToEmail: string | null
    domain: string | null
  }>
  sanitizeEmailDisplayName(value: string | null | undefined): string
  formatFromAddress(name: string | null | undefined, email: string): string
  resolveVerifiedFromEmail(config: { domain: string | null; fromEmail: string | null }): string | null
}>(
  routingSource
    .slice(0, routingPureEnd)
    .replace(/^import \{ db \} from "@\/lib\/db"\n/, "")
)

assertValidationValue(
  routingPure.normalizeStudioEmailDomain("  Mail.RiverFlow.COM  "),
  "mail.riverflow.com",
  "studio domains should be trimmed and normalized before they are stored or compared",
)
assertValidationValue(
  routingPure.normalizeStudioEmailDomain("b\u00fccher.example"),
  "xn--bcher-kva.example",
  "internationalized studio domains should be normalized to their ASCII DNS form",
)
for (const invalidDomain of [
  "https://mail.riverflow.com",
  "mail.riverflow.com/path",
  "mail.riverflow.com:443",
  "mail.riverflow.com.",
  "mail riverflow.com",
  "-mail.riverflow.com",
  "localhost",
]) {
  assertValidationError(
    routingPure.normalizeStudioEmailDomain(invalidDomain),
    /Domain must/,
    `unsafe or non-public studio domain should be rejected: ${invalidDomain}`,
  )
}

assertValidationValue(
  routingPure.validateStudioEmailConfigInput({
    fromName: "  Riverflow Studio  ",
    fromEmail: "News@MAIL.RIVERFLOW.COM",
    replyToEmail: "Owner@Example.COM",
    domain: "mail.riverflow.com",
  }),
  {
    fromName: "Riverflow Studio",
    fromEmail: "News",
    replyToEmail: "Owner@example.com",
    domain: "mail.riverflow.com",
  },
  "a legacy full From address should be accepted only for the exact normalized studio domain",
)
assertValidationValue(
  routingPure.validateStudioEmailConfigInput({
    fromName: "Riverflow Studio",
    fromEmail: "campaigns",
    replyToEmail: null,
    domain: "mail.riverflow.com",
  }),
  {
    fromName: "Riverflow Studio",
    fromEmail: "campaigns",
    replyToEmail: null,
    domain: "mail.riverflow.com",
  },
  "the preferred From local-part input should remain valid",
)
for (const invalidFrom of [
  "news@evil.example",
  "news@sub.mail.riverflow.com",
  "news@@mail.riverflow.com",
  ".news",
  "news.",
  "news..team",
  "news\r\nBcc: victim@example.com",
]) {
  assertValidationError(
    routingPure.validateStudioEmailConfigInput({
      fromName: "Riverflow Studio",
      fromEmail: invalidFrom,
      replyToEmail: null,
      domain: "mail.riverflow.com",
    }),
    /From address/,
    `invalid or cross-domain From input should be rejected: ${JSON.stringify(invalidFrom)}`,
  )
}
assertValidationError(
  routingPure.validateStudioEmailConfigInput({
    fromName: "Riverflow Studio",
    fromEmail: "news@mail.riverflow.com",
    replyToEmail: null,
    domain: null,
  }),
  /studio's configured domain/,
  "a full From address must not be accepted without the matching configured domain",
)

assertValidationValue(
  routingPure.normalizeStandaloneEmailAddress("  Owner@B\u00dcCHER.example  "),
  "Owner@xn--bcher-kva.example",
  "reply-to addresses should preserve the local part and normalize their domain",
)
for (const invalidReplyTo of [
  "Riverflow <owner@example.com>",
  "owner @example.com",
  "owner@example.com\r\nBcc:victim@example.com",
  "owner@@example.com",
  "owner@localhost",
  "owner@example.com:443",
]) {
  assertValidationError(
    routingPure.normalizeStandaloneEmailAddress(invalidReplyTo),
    /Reply-to address/,
    `invalid Reply-To input should be rejected: ${JSON.stringify(invalidReplyTo)}`,
  )
}
assertValidationError(
  routingPure.validateStudioEmailConfigInput({
    fromName: "Riverflow\r\nBcc: victim@example.com",
    fromEmail: "news",
    replyToEmail: null,
    domain: "mail.riverflow.com",
  }),
  /From name/,
  "display names must not permit header injection",
)
assert.equal(
  routingPure.resolveVerifiedFromEmail({ domain: "mail.riverflow.com", fromEmail: null }),
  "hello@mail.riverflow.com",
  "verified custom domains should use the safe hello local-part when none is configured",
)
assert.equal(
  routingPure.resolveVerifiedFromEmail({ domain: "mail.riverflow.com", fromEmail: "news@evil.example" }),
  null,
  "a stored cross-domain From address must never be resolved as a verified sender",
)
assert.equal(
  routingPure.formatFromAddress(' Riverflow <Studio>\r\n"Injected" ', "news@mail.riverflow.com"),
  "Riverflow Studio Injected <news@mail.riverflow.com>",
  "formatted From display names should be stripped of header and address delimiters",
)

assert.match(
  routingSource,
  /FALLBACK_EMAIL_DOMAIN = process\.env\.FALLBACK_EMAIL_DOMAIN \|\| "notify\.thecurrent\.app"/,
  "studio email routing should default fallback sends to notify.thecurrent.app",
)

assert.match(
  routingSource,
  /const hasVerifiedCustomDomain =[\s\S]*!config\.useFallback[\s\S]*config\.domainStatus === "verified"[\s\S]*!!config\.verifiedAt[\s\S]*!!config\.domain[\s\S]*!!config\.resendDomainId/,
  "custom sender domains should only be used after verified status, verifiedAt, domain, and Resend domain id are present",
)

assert.match(
  routingSource,
  /from: formatFromAddress\(config\?\.fromName \|\| studio\.name, `\$\{studio\.subdomain\}@\$\{FALLBACK_EMAIL_DOMAIN\}`\)/,
  "unverified or fallback studio email routing should send from the studio notify subdomain",
)

assert.match(
  routingSource,
  /from: formatFromAddress\(config\.fromName \|\| studio\.name, verifiedFromEmail!\)/,
  "verified custom routing should use the configured custom from address",
)

assert.match(
  emailSource,
  /if \(studioId\) \{[\s\S]*const studioFrom = await getStudioFromAddress\(studioId\)[\s\S]*fromAddress = studioFrom\.from/,
  "studio-scoped email sends should resolve the studio routing before calling Resend",
)

assert.match(
  emailSource,
  /if \(from && from\.trim\(\) !== studioFrom\.from\) \{[\s\S]*Explicit From address does not match the studio's verified sender[\s\S]*fromAddress = studioFrom\.from/,
  "an explicit studio From address should be accepted only by exact match and never replace resolved routing",
)

assert.match(
  emailSource,
  /if \(from && from\.trim\(\) !== platformFrom\) \{[\s\S]*Explicit From address does not match the platform sender[\s\S]*fromAddress = platformFrom/,
  "an explicit platform From address should also require an exact match",
)

assert.doesNotMatch(
  emailSource,
  /fromAddress\s*=\s*from(?:\s|$)/,
  "caller-provided From text must never be passed to the provider as the authoritative sender",
)

const providerMetadataStart = emailSource.indexOf("const EMAIL_HEADER_NAME")
const providerMetadataEnd = emailSource.indexOf("/**\n * Get the from address")
assert.ok(
  providerMetadataStart > 0 && providerMetadataEnd > providerMetadataStart,
  "email provider metadata validation should remain available before sending",
)
const providerMetadata = loadPureModule<{
  validateProviderMetadata(params: {
    idempotencyKey?: string
    headers?: Record<string, string>
    tags?: Array<{ name: string; value: string }>
  }): string | null
}>(
  [
    "type SendEmailParams = { idempotencyKey?: string; headers?: Record<string, string>; tags?: Array<{ name: string; value: string }> }",
    emailSource.slice(providerMetadataStart, providerMetadataEnd),
    "export { validateProviderMetadata }",
  ].join("\n")
)

assert.equal(
  providerMetadata.validateProviderMetadata({
    idempotencyKey: "campaign:cmp_123:client:client_456",
    headers: {
      "List-Unsubscribe": "<https://current.example/api/marketing/opt-out?token=safe>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    tags: [
      { name: "kind", value: "campaign" },
      { name: "campaign_id", value: "cmp_123" },
      { name: "delivery_id", value: "delivery_456" },
      { name: "client_id", value: "client_456" },
    ],
  }),
  null,
  "stable campaign idempotency, unsubscribe headers, and opaque tracking tags should pass provider validation",
)
for (const invalidIdempotencyKey of ["", " leading-space", "trailing-space ", "campaign\r\nBcc", "x".repeat(257)]) {
  assert.match(
    providerMetadata.validateProviderMetadata({ idempotencyKey: invalidIdempotencyKey }) || "",
    /idempotency key/,
    `unsafe provider idempotency key should be rejected: ${JSON.stringify(invalidIdempotencyKey)}`,
  )
}
for (const headers of [
  { "Bad Header": "value" },
  { "X-Campaign": "safe\r\nBcc: victim@example.com" },
] as Array<Record<string, string>>) {
  assert.match(
    providerMetadata.validateProviderMetadata({ headers }) || "",
    /invalid custom header/,
    "invalid header names and injected header values should be rejected",
  )
}
assert.match(
  providerMetadata.validateProviderMetadata({ tags: [{ name: "campaign:id", value: "cmp_123" }] }) || "",
  /Email tags/,
  "provider tag names should be restricted to Resend-safe characters",
)
assert.match(
  providerMetadata.validateProviderMetadata({
    tags: Array.from({ length: 76 }, (_, index) => ({ name: `tag_${index}`, value: "safe" })),
  }) || "",
  /more than 75 tags/,
  "provider tag counts should be bounded",
)

assert.match(
  emailSource,
  /resend\.emails\.send\(\s*\{[\s\S]*from: fromAddress,[\s\S]*headers,[\s\S]*tags,[\s\S]*\},\s*idempotencyKey \? \{ idempotencyKey \} : undefined\s*\)/,
  "Resend should receive validated headers and tags in the payload and idempotency in request options",
)

assert.match(
  campaignDeliveryRenderingSource,
  /from: params\.fromAddress,[\s\S]*replyTo: params\.replyTo \|\| undefined/,
  "campaign delivery should pass its captured per-studio sender and reply address through the hardened email helper",
)
assert.match(
  campaignDeliveryRenderingSource,
  /"List-Unsubscribe": `<\$\{params\.unsubscribeUrl\}>`[\s\S]*"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"/,
  "campaign email should include both standard one-click unsubscribe headers",
)
for (const tag of [
  ["kind", "campaign"],
  ["campaign_id", "params.campaignId"],
  ["delivery_id", "params.deliveryId"],
  ["client_id", "params.clientId"],
] as const) {
  const [name, value] = tag
  assert.ok(
    campaignDeliveryRenderingSource.includes(`{ name: "${name}", value: ${value === "campaign" ? `"${value}"` : value} }`),
    `campaign delivery should attach the ${name} Resend tag`,
  )
}
assert.match(
  campaignDeliveryRenderingSource,
  /idempotencyKey: params\.idempotencyKey/,
  "campaign delivery should pass its stable recipient idempotency key to Resend",
)

assert.match(
  clientFormsSource,
  /const fromAddress = await getStudioFromAddress\(studio\.id\)[\s\S]*sentFromEmail: fromAddress\.from/,
  "form request records should persist the resolved sender address used for the delivery trail",
)

assert.match(
  clientFormsSource,
  /sendStudioEmail\(studio\.id,[\s\S]*subject: created\.subject \|\| buildFormRequestSubject\(template\)/,
  "form request emails should use studio email routing, not the platform sender",
)

assert.match(
  clientFormsSource,
  /sendStudioEmail\(studio\.id,[\s\S]*subject: buildSignedCopySubject\(template\)/,
  "signed-copy emails to clients should use studio email routing",
)

assert.ok(
  emailSource.includes("export function generateAutomationJobReplyAddress(jobId: string, customDomain?: string): string") &&
    emailSource.includes("return `reply+j_${jobId}@${domain}`"),
  "automation job reply-to addresses should use a short job id alias that stays within email local-part limits",
)

assert.ok(
  emailSource.includes("export function generateMessageReplyAddress(messageId: string, customDomain?: string): string") &&
    emailSource.includes("return `reply+m_${messageId}@${domain}`"),
  "client message reply-to addresses should use a short message id alias that stays within email local-part limits",
)

assert.match(
  emailSource,
  /status: "QUEUED"[\s\S]*generateMessageReplyAddress\(dbMessage\.id, studioFrom\.replyDomain\)[\s\S]*status: "SENT"/,
  "client tracked email sends should create the message first, then use its short id in the reply alias",
)

assert.match(
  automationJobsSource,
  /replyTo: generateAutomationJobReplyAddress\(job\.id, studioEmailConfig\?\.replyDomain\)/,
  "automation email sends should use the short automation job reply-to alias",
)

assert.match(
  inboundEmailWebhookSource,
  /const automationJobMatch = threadId\.match\(\/\^j_\(\.\+\)\$\/\)/,
  "inbound email webhook should parse short automation job reply aliases",
)

assert.match(
  inboundEmailWebhookSource,
  /const messageMatch = threadId\.match\(\/\^m_\(\.\+\)\$\/\)/,
  "inbound email webhook should parse short client message reply aliases",
)

assert.match(
  inboundEmailWebhookSource,
  /where: \{ id: parsed\.messageId \}[\s\S]*replyToId: originalMessage\.id/,
  "inbound short message replies should resolve the original outbound message",
)

assert.match(
  inboundEmailWebhookSource,
  /where: \{ id: parsed\.automationJobId \}[\s\S]*replyToId: job\.id[\s\S]*cancelPendingAutomationJobsForReply\(\{[\s\S]*replyToJobId: job\.id/,
  "inbound automation job replies should resolve the job, store the inbound message, and cancel reply-sensitive follow-ups",
)

const outboundParserStart = outboundEventsSource.indexOf("const RESEND_OUTBOUND_EMAIL_EVENTS")
const outboundParserEnd = outboundEventsSource.indexOf("function deliveryStatusForEvent")
assert.ok(
  outboundParserStart >= 0 && outboundParserEnd > outboundParserStart,
  "outbound lifecycle event parsing should remain independently testable",
)
const outboundParser = loadPureModule<{
  isResendOutboundEmailEvent(payload: unknown): boolean
  parseEvent(payload: unknown): null | {
    type: string
    emailId: string
    occurredAt: Date
    recipients: string[]
    tags: Record<string, string>
    failureReason: string | null
  }
}>(
  [
    outboundEventsSource.slice(outboundParserStart, outboundParserEnd),
    "export { parseEvent }",
  ].join("\n")
)

for (const type of [
  "email.scheduled",
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.opened",
  "email.clicked",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
]) {
  assert.equal(
    outboundParser.isResendOutboundEmailEvent({ type }),
    true,
    `${type} should be routed into outbound lifecycle handling`,
  )
}
assert.equal(
  outboundParser.isResendOutboundEmailEvent({ type: "email.received" }),
  false,
  "inbound received mail should remain on the reply-processing path",
)
assert.equal(
  outboundParser.isResendOutboundEmailEvent({ type: "email.unknown" }),
  false,
  "unknown provider events should not mutate delivery state",
)

const parsedBounce = outboundParser.parseEvent({
  type: "email.bounced",
  created_at: "2026-07-15T12:30:00.000Z",
  data: {
    email_id: "re_bounce_123",
    to: ["Client Name <CLIENT@Example.COM>"],
    tags: [
      { name: "kind", value: "campaign" },
      { name: "campaign_id", value: "cmp_123" },
      { name: "client_id", value: "client_456" },
    ],
    bounce: {
      message: "Mailbox unavailable",
      subType: "Permanent",
      diagnosticCode: ["5.1.1"],
    },
  },
})
assert.ok(parsedBounce, "a well-formed bounce should be parsed")
assert.equal(parsedBounce?.emailId, "re_bounce_123")
assert.deepEqual(parsedBounce?.recipients, ["client@example.com"], "webhook recipients should be normalized")
assert.deepEqual(
  parsedBounce?.tags,
  { kind: "campaign", campaign_id: "cmp_123", client_id: "client_456" },
  "signed server-generated Resend tags should be recovered for the send/persist race",
)
assert.match(parsedBounce?.failureReason || "", /Mailbox unavailable.*Permanent.*5\.1\.1/)
assert.equal(
  parsedBounce?.occurredAt.toISOString(),
  "2026-07-15T12:30:00.000Z",
  "delivery lifecycle timestamps should use the provider event time",
)
assert.equal(
  outboundParser.parseEvent({ type: "email.sent", data: { to: "client@example.com" } }),
  null,
  "lifecycle events without a provider email id should be rejected",
)
assert.equal(
  outboundParser.parseEvent({
    type: "email.complained",
    data: { email_id: "re_complaint", to: "client@example.com" },
  })?.failureReason,
  "Recipient reported this email as spam",
  "complaints should retain a clear failure reason",
)

const deliveryStatusStart = outboundEventsSource.indexOf("function deliveryStatusForEvent")
const deliveryStatusEnd = outboundEventsSource.indexOf("function messageStatusForEvent")
const deliveryStatus = loadPureModule<{
  deliveryStatusForEvent(type: string): string | null
  allowedDeliveryStatuses(next: string): string[]
}>(
  [
    "type ResendOutboundEmailEventType = string",
    "const CampaignDeliveryStatus = { PENDING: 'PENDING', PROCESSING: 'PROCESSING', SENT: 'SENT', DELIVERED: 'DELIVERED', OPENED: 'OPENED', CLICKED: 'CLICKED', SKIPPED: 'SKIPPED', FAILED: 'FAILED', BOUNCED: 'BOUNCED', COMPLAINED: 'COMPLAINED', CANCELLED: 'CANCELLED' } as const",
    "type CampaignDeliveryStatus = (typeof CampaignDeliveryStatus)[keyof typeof CampaignDeliveryStatus]",
    outboundEventsSource.slice(deliveryStatusStart, deliveryStatusEnd),
    "export { deliveryStatusForEvent, allowedDeliveryStatuses }",
  ].join("\n")
)
assert.deepEqual(
  Object.fromEntries([
    "email.sent",
    "email.delivery_delayed",
    "email.delivered",
    "email.opened",
    "email.clicked",
    "email.bounced",
    "email.complained",
    "email.failed",
    "email.suppressed",
  ].map((type) => [type, deliveryStatus.deliveryStatusForEvent(type)])),
  {
    "email.sent": "SENT",
    "email.delivery_delayed": "SENT",
    "email.delivered": "DELIVERED",
    "email.opened": "OPENED",
    "email.clicked": "CLICKED",
    "email.bounced": "BOUNCED",
    "email.complained": "COMPLAINED",
    "email.failed": "FAILED",
    "email.suppressed": "FAILED",
  },
  "provider events should map to the expected terminal or progressive delivery states",
)
assert.equal(deliveryStatus.deliveryStatusForEvent("email.scheduled"), null)
assert.deepEqual(
  deliveryStatus.allowedDeliveryStatuses("DELIVERED"),
  ["PENDING", "PROCESSING", "SENT"],
  "a late delivered event may advance pre-delivery states but must not downgrade opens or clicks",
)
assert.deepEqual(
  deliveryStatus.allowedDeliveryStatuses("COMPLAINED"),
  ["PENDING", "PROCESSING", "SENT", "DELIVERED", "OPENED", "CLICKED", "FAILED", "BOUNCED"],
  "a complaint should override every prior delivery outcome except skipped or cancelled",
)

const messageStatusStart = outboundEventsSource.indexOf("function messageStatusForEvent")
const messageStatusEnd = outboundEventsSource.indexOf("function deliveryTimestampFields")
const messageStatus = loadPureModule<{
  messageStatusForEvent(type: string): string | null
  allowedMessageStatuses(next: string): string[]
  isSuccessfulDeliveryStatus(status: string | null): boolean
  messageStatusForSuccessfulDelivery(status: string): string | null
}>(
  [
    "type ResendOutboundEmailEventType = string",
    "const MessageStatus = { DRAFT: 'DRAFT', QUEUED: 'QUEUED', SENT: 'SENT', DELIVERED: 'DELIVERED', FAILED: 'FAILED', BOUNCED: 'BOUNCED', OPENED: 'OPENED', CLICKED: 'CLICKED' } as const",
    "type MessageStatus = (typeof MessageStatus)[keyof typeof MessageStatus]",
    "const CampaignDeliveryStatus = { PENDING: 'PENDING', PROCESSING: 'PROCESSING', SENT: 'SENT', DELIVERED: 'DELIVERED', OPENED: 'OPENED', CLICKED: 'CLICKED', SKIPPED: 'SKIPPED', FAILED: 'FAILED', BOUNCED: 'BOUNCED', COMPLAINED: 'COMPLAINED', CANCELLED: 'CANCELLED' } as const",
    "type CampaignDeliveryStatus = (typeof CampaignDeliveryStatus)[keyof typeof CampaignDeliveryStatus]",
    outboundEventsSource.slice(messageStatusStart, messageStatusEnd),
    "export { messageStatusForEvent, allowedMessageStatuses, isSuccessfulDeliveryStatus, messageStatusForSuccessfulDelivery }",
  ].join("\n")
)
assert.equal(messageStatus.messageStatusForEvent("email.complained"), "FAILED")
assert.equal(messageStatus.messageStatusForEvent("email.bounced"), "BOUNCED")
assert.deepEqual(
  messageStatus.allowedMessageStatuses("CLICKED"),
  ["DRAFT", "QUEUED", "SENT", "DELIVERED", "OPENED"],
  "a click may advance earlier states while repeats remain unchanged and earlier events cannot regress it",
)
assert.equal(
  messageStatus.allowedMessageStatuses("DELIVERED").includes("FAILED"),
  false,
  "generic success transitions must not resurrect failed Messages",
)
assert.equal(messageStatus.isSuccessfulDeliveryStatus("FAILED"), false)
assert.equal(messageStatus.isSuccessfulDeliveryStatus("CLICKED"), true)
assert.equal(
  messageStatus.messageStatusForSuccessfulDelivery("OPENED"),
  "OPENED",
  "a repaired Message should use the Delivery's already-observed monotonic success state",
)

const deliveryTimestampStart = outboundEventsSource.indexOf("function deliveryTimestampFields")
const deliveryTimestampEnd = outboundEventsSource.indexOf("function messageTimestampFields")
const deliveryTimestampSource = outboundEventsSource.slice(deliveryTimestampStart, deliveryTimestampEnd)
assert.equal(
  deliveryTimestampSource.match(/case "email\.delivery_delayed":/g)?.length,
  1,
  "delivery-delayed timestamps should have exactly one switch case",
)

assert.match(
  outboundEventsSource,
  /findUnique\(\{\s*where: \{ providerMessageId: event\.emailId \}/,
  "outbound events should primarily resolve the exact provider message id",
)
assert.match(
  outboundEventsSource,
  /event\.tags\.kind === "campaign"[\s\S]*taggedDeliveryId[\s\S]*providerMessageId: event\.emailId/,
  "signed campaign tags should safely recover a provider webhook that beats id persistence",
)
assert.match(
  outboundEventsSource,
  /SELECT status, "messageId", "providerMessageId"[\s\S]*FROM "CampaignDelivery"[\s\S]*FOR UPDATE/,
  "campaign webhooks should lock the matched Delivery after locking its Campaign",
)
assert.match(
  outboundEventsSource,
  /linkedMessageIdentity[\s\S]*externalId: null[\s\S]*data: \{ externalId: event\.emailId \}[\s\S]*externalId: event\.emailId/,
  "a signed matched Delivery should backfill only a linked Message with no conflicting provider id",
)
assert.match(
  outboundEventsSource,
  /const successEvent = nextStatus !== null && isSuccessfulDeliveryStatus\(nextStatus\)[\s\S]*const deliveryIsSuccessful = isSuccessfulDeliveryStatus\(currentDeliveryStatus\)[\s\S]*if \(!successEvent \|\| deliveryIsSuccessful\)[\s\S]*status: MessageStatus\.FAILED[\s\S]*status: repairedStatus,[\s\S]*failedReason: null/,
  "a success webhook should repair a failed linked Message only when its locked Delivery is successful",
)
assert.match(
  outboundEventsSource,
  /select: \{ id: true, studioId: true, clientId: true, campaignId: true, automationId: true \}[\s\S]*message\.automationId && \(event\.type === "email\.opened" \|\| event\.type === "email\.clicked"\)[\s\S]*recomputeAutomationEngagementCounts\(tx, message\.automationId\)/,
  "an open or click on an automation email should update that automation's opened and clicked totals",
)
assert.match(
  outboundEventsSource,
  /async function recomputeAutomationEngagementCounts[\s\S]*FROM "Automation" WHERE id = \$\{automationId\} FOR UPDATE[\s\S]*openedAt: \{ not: null \}[\s\S]*clickedAt: \{ not: null \}[\s\S]*data: \{ totalOpened, totalClicked \}/,
  "automation engagement totals should be recounted under a row lock, never incremented, so repeated provider events cannot double count",
)
const campaignLifecycleLockIndex = outboundEventsSource.indexOf("if (lockedCampaignId !== delivery.campaignId)")
const deliveryLifecycleLockIndex = outboundEventsSource.indexOf(
  'SELECT status, "messageId", "providerMessageId"',
  campaignLifecycleLockIndex,
)
const linkedMessageBackfillIndex = outboundEventsSource.indexOf(
  "data: { externalId: event.emailId }",
  deliveryLifecycleLockIndex,
)
assert.ok(
  campaignLifecycleLockIndex >= 0 &&
    deliveryLifecycleLockIndex > campaignLifecycleLockIndex &&
    linkedMessageBackfillIndex > deliveryLifecycleLockIndex,
  "campaign webhook mutations should preserve Campaign -> Delivery -> Message lock order",
)
assert.match(
  outboundEventsSource,
  /event\.recipients\.includes\(extractEmailAddress\(delivery\.toAddress\)\)[\s\S]*reason: "recipient_mismatch"/,
  "a lifecycle event for a different recipient must not mutate the delivery",
)
assert.match(
  outboundEventsSource,
  /event\.type === "email\.complained"[\s\S]*id: delivery\.clientId,[\s\S]*studioId: delivery\.studioId,[\s\S]*marketingEmailOptIn: false[\s\S]*marketingConsentSource: "EMAIL_COMPLAINT"[\s\S]*marketingConsentUpdatedAt:/,
  "a complaint should opt that client out of marketing email for the correct studio",
)
assert.match(
  outboundEventsSource,
  /sentCount[\s\S]*sentAt: \{ not: null \}[\s\S]*deliveredAt: \{ not: null \}[\s\S]*openedAt: \{ not: null \}[\s\S]*clickedAt: \{ not: null \}/,
  "campaign engagement counters should be recomputed from idempotent lifecycle timestamps",
)
assert.match(
  outboundEventsSource,
  /failedCount[\s\S]*CampaignDeliveryStatus\.FAILED[\s\S]*CampaignDeliveryStatus\.BOUNCED[\s\S]*CampaignDeliveryStatus\.COMPLAINED/,
  "campaign failure totals should include provider failures, bounces, and complaints",
)
assert.match(
  outboundEventsSource,
  /lockedCampaignId !== delivery\.campaignId[\s\S]*FOR UPDATE[\s\S]*await recomputeCampaignCounts/,
  "per-campaign lifecycle changes should be serialized before recomputing counters",
)

const signatureVerificationIndex = inboundEmailWebhookSource.indexOf("wh.verify(rawBody")
const outboundDispatchIndex = inboundEmailWebhookSource.indexOf("if (isResendOutboundEmailEvent(parsedPayload))")
const inboundDispatchIndex = inboundEmailWebhookSource.indexOf('payloadRecord?.type !== "email.received"')
assert.ok(
  signatureVerificationIndex >= 0 &&
    outboundDispatchIndex > signatureVerificationIndex &&
    inboundDispatchIndex > outboundDispatchIndex,
  "the shared Resend webhook should verify its signature, dispatch outbound events, then handle inbound replies",
)
assert.match(
  inboundEmailWebhookSource,
  /result\.reason === "campaign_delivery_not_found"[\s\S]*status: 503/,
  "the webhook should ask Resend to retry the narrow send/persist race",
)

for (const [label, source] of [
  ["studio settings", studioEmailConfigRoute],
  ["HQ studio settings", hqEmailConfigRoute],
] as const) {
  assert.match(
    source,
    /validateStudioEmailConfigInput\(\{\s*fromName: body\?\.fromName,\s*fromEmail: body\?\.fromEmail,\s*replyToEmail: body\?\.replyToEmail,\s*domain: body\?\.domain/,
    `${label} should validate every editable sender field at the server boundary`,
  )
  assert.match(
    source,
    /if \(!validation\.success\) \{\s*return NextResponse\.json\(\{ error: validation\.error \}, \{ status: 400 \}\)/,
    `${label} should reject invalid sender configuration without persisting it`,
  )
  assert.match(
    source,
    /fromName: normalized\.fromName,\s*fromEmail: normalized\.fromEmail,\s*replyToEmail: normalized\.replyToEmail,\s*domain: normalized\.domain/,
    `${label} should persist only normalized sender configuration values`,
  )
  assert.match(
    source,
    /domain: \{ equals: normalized\.domain, mode: "insensitive" \}[\s\S]*status: 409/,
    `${label} should prevent one verified sending domain being assigned to multiple studios`,
  )
  assert.match(
    source,
    /domainChanged[\s\S]*resendDomainId: null,[\s\S]*verifiedAt: null,[\s\S]*useFallback: true/,
    `${label} should immediately fall back when a custom domain changes or is removed`,
  )
  assert.match(
    source,
    /useFallback: result\.status === "verified" \? false : config\.useFallback/,
    `${label} should disable fallback only after Resend reports the domain as verified`,
  )
}

console.log("studio email routing checks passed")
