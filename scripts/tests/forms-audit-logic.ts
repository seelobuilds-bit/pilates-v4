import assert from "node:assert/strict"
import {
  CLIENT_FORM_AUDIT_EVENT_TYPES,
  compactClientFormAuditMetadata,
  shouldRecordClientFormOpenedEvent,
} from "../../src/lib/client-form-audit"

assert.deepEqual(CLIENT_FORM_AUDIT_EVENT_TYPES, [
  "REQUEST_SENT",
  "REQUEST_OPENED",
  "REQUEST_SIGNED",
  "SIGNED_COPY_SENT",
  "EVIDENCE_EXPORTED",
  "EVIDENCE_PDF_STORED",
])

assert.equal(shouldRecordClientFormOpenedEvent(null), true)
assert.equal(shouldRecordClientFormOpenedEvent(undefined), true)
assert.equal(shouldRecordClientFormOpenedEvent(new Date("2026-01-01T00:00:00.000Z")), false)

assert.deepEqual(
  compactClientFormAuditMetadata({
    subject: "Waiver",
    sent: true,
    count: 2,
    missing: undefined,
    empty: null,
    channels: ["email", "sms"],
    nested: { signedEvidenceHash: "abc123" },
  }),
  {
    subject: "Waiver",
    sent: true,
    count: 2,
    empty: null,
    channels: ["email", "sms"],
    nested: "{\"signedEvidenceHash\":\"abc123\"}",
  }
)

console.log("Forms audit logic tests passed.")
