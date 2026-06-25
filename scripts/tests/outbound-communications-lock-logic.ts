import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const lockHelper = readSource("src/lib/studio-outbound-communications.ts")
assert.match(lockHelper, /DEFAULT_LOCKED_STUDIO_SUBDOMAINS = \["reformed", "reformed-ukauseed1"\]/, "Reformed should be locked by default while live-data testing")
assert.match(lockHelper, /OUTBOUND_COMMUNICATIONS_LOCKED_STUDIO_SUBDOMAINS/, "lock helper should support an env override")
assert.match(lockHelper, /DEFAULT_LOCKED_STUDIO_EMAIL_ALLOWLIST = \["seelobuilds@gmail.com", "seelocurrent@gmail.com"\]/, "locked studios should allow only the explicit Reformed test emails by default")
assert.match(lockHelper, /OUTBOUND_COMMUNICATIONS_LOCKED_STUDIO_EMAIL_ALLOWLIST/, "lock helper should support an email allowlist override")
assert.match(lockHelper, /outboundCommunicationsLocked/, "lock helper should support a studio config flag")
assert.match(lockHelper, /normalized === "none"/, "lock helper should support an env unlock escape hatch")
assert.match(lockHelper, /recipients.every/, "locked-studio email allowlist should require every recipient to be allowed")

const emailService = readSource("src/lib/email.ts")
assert.match(emailService, /getStudioOutboundCommunicationLock/, "studio email helper should check the outbound communication lock")
assert.match(emailService, /isLockedStudioEmailRecipientAllowed/, "studio email helper should support explicit test-recipient allowlisting")
assert.match(emailService, /createBlockedOutboundMessageId\("email"\)/, "studio email helper should return a blocked email id")
assert.ok(
  emailService.indexOf("isLockedStudioEmailRecipientAllowed") < emailService.indexOf("resend.emails.send"),
  "studio email helper should check the lock before Resend sends"
)

const communicationsService = readSource("src/lib/communications.ts")
assert.match(communicationsService, /getStudioOutboundCommunicationLock/, "communications helper should check the outbound communication lock")
assert.match(communicationsService, /isLockedStudioEmailRecipientAllowed/, "communications email helper should support explicit test-recipient allowlisting")
assert.match(communicationsService, /createBlockedOutboundMessageId\("sms"\)/, "SMS helper should return a blocked SMS id")
assert.match(communicationsService, /createBlockedOutboundMessageId\("email"\)/, "communications email helper should return a blocked email id")
assert.ok(
  communicationsService.indexOf("SMS BLOCKED BY STUDIO OUTBOUND COMMUNICATION LOCK") < communicationsService.indexOf("twilioClient.messages.create"),
  "SMS helper should check the lock before Twilio sends"
)
assert.ok(
  communicationsService.indexOf("EMAIL BLOCKED BY STUDIO OUTBOUND COMMUNICATION LOCK") < communicationsService.indexOf("resend.emails.send"),
  "communications email helper should check the lock before Resend sends"
)

console.log("Outbound communications lock logic passed")
