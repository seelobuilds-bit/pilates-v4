import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const routingSource = readFileSync(join(root, "src/lib/studio-email-routing.ts"), "utf8")
const emailSource = readFileSync(join(root, "src/lib/email.ts"), "utf8")
const clientFormsSource = readFileSync(join(root, "src/lib/client-forms.ts"), "utf8")
const automationJobsSource = readFileSync(join(root, "src/lib/automation-jobs.ts"), "utf8")
const inboundEmailWebhookSource = readFileSync(join(root, "src/app/api/webhooks/email/inbound/route.ts"), "utf8")
const studioEmailConfigRoute = readFileSync(join(root, "src/app/api/studio/email-config/route.ts"), "utf8")
const hqEmailConfigRoute = readFileSync(join(root, "src/app/api/hq/studios/[studioId]/email-config/route.ts"), "utf8")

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
  /from: formatFromAddress\(config\.fromName \|\| studio\.name, resolveVerifiedFromEmail\(config\)\)/,
  "verified custom routing should use the configured custom from address",
)

assert.match(
  emailSource,
  /if \(studioId\) \{[\s\S]*const studioFrom = await getStudioFromAddress\(studioId\)[\s\S]*fromAddress = studioFrom\.from/,
  "studio-scoped email sends should resolve the studio routing before calling Resend",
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

for (const [label, source] of [
  ["studio settings", studioEmailConfigRoute],
  ["HQ studio settings", hqEmailConfigRoute],
] as const) {
  assert.match(
    source,
    /useFallback: result\.status === "verified" \? false : config\.useFallback/,
    `${label} should disable fallback only after Resend reports the domain as verified`,
  )
}

console.log("studio email routing checks passed")
