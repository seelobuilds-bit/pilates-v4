import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { buildClientContactUpdate, isValidClientEmail } from "../../src/lib/client-contact-update"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const current = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  phone: "+15551234567",
  marketingSmsOptIn: true,
}

function expectOk(result: ReturnType<typeof buildClientContactUpdate>) {
  assert.equal(result.ok, true, `Expected update to succeed, got: ${JSON.stringify(result)}`)
  if (!result.ok) throw new Error("unreachable")
  return result
}

// Absent keys must not be written, so a partial edit cannot blank other fields.
const untouched = expectOk(buildClientContactUpdate({ body: {}, current }))
assert.deepEqual(untouched.changes, {}, "Empty body should produce no changes")
assert.equal(untouched.emailChanged, false, "Empty body should not flag an email change")

const notesOnly = expectOk(
  buildClientContactUpdate({ body: { healthIssues: "knee" }, current })
)
assert.deepEqual(notesOnly.changes, {}, "Unrelated fields should not touch contact details")

// Values are trimmed, and a no-op edit produces no write.
const trimmed = expectOk(
  buildClientContactUpdate({
    body: { firstName: "  Grace  ", email: "  grace@example.com  ", phone: " +15559999999 " },
    current,
  })
)
assert.equal(trimmed.changes.firstName, "Grace", "First name should be trimmed")
assert.equal(trimmed.changes.email, "grace@example.com", "Email should be trimmed")
assert.equal(trimmed.changes.phone, "+15559999999", "Phone should be trimmed")
assert.equal(trimmed.emailChanged, true, "A different email should flag an identity change")

const unchanged = expectOk(
  buildClientContactUpdate({ body: { email: "ada@example.com", firstName: "Ada" }, current })
)
assert.deepEqual(unchanged.changes, {}, "Re-submitting identical values should write nothing")

// Login matches email case-insensitively, so case-only edits persist without
// counting as a change of identity.
const recased = expectOk(buildClientContactUpdate({ body: { email: "Ada@Example.com" }, current }))
assert.equal(recased.changes.email, "Ada@Example.com", "Case-only edits should still be persisted")
assert.equal(recased.emailChanged, false, "Case-only edits should not flag an identity change")

// Required fields cannot be blanked.
for (const [field, message] of [
  ["firstName", "First name is required"],
  ["lastName", "Last name is required"],
  ["email", "Email is required"],
] as const) {
  const blank = buildClientContactUpdate({ body: { [field]: "   " }, current })
  assert.equal(blank.ok, false, `Blank ${field} should be rejected`)
  if (!blank.ok) assert.equal(blank.error, message, `Blank ${field} should explain itself`)
}

const badEmail = buildClientContactUpdate({ body: { email: "not-an-email" }, current })
assert.equal(badEmail.ok, false, "Malformed email should be rejected")
if (!badEmail.ok) assert.equal(badEmail.error, "Enter a valid email address")

assert.equal(isValidClientEmail("a@b.co"), true, "Simple addresses should validate")
assert.equal(isValidClientEmail("a@b"), false, "Addresses without a TLD should not validate")
assert.equal(isValidClientEmail("a b@c.com"), false, "Addresses with spaces should not validate")

// Phone is optional and clearing it must withdraw SMS consent, which cannot be
// honoured without a number.
const clearedPhone = expectOk(buildClientContactUpdate({ body: { phone: "" }, current }))
assert.equal(clearedPhone.changes.phone, null, "Empty phone should clear the stored number")
assert.equal(clearedPhone.changes.marketingSmsOptIn, false, "Clearing phone should drop SMS consent")
assert.equal(clearedPhone.nextPhone, null, "Cleared phone should be reported as null")

const clearedWithoutConsent = expectOk(
  buildClientContactUpdate({
    body: { phone: "" },
    current: { ...current, marketingSmsOptIn: false },
  })
)
assert.equal(
  clearedWithoutConsent.changes.marketingSmsOptIn,
  undefined,
  "Clearing phone should not write consent that was already off"
)

const keptPhone = expectOk(buildClientContactUpdate({ body: { firstName: "Grace" }, current }))
assert.equal(
  keptPhone.changes.marketingSmsOptIn,
  undefined,
  "Edits that leave the phone alone should not touch SMS consent"
)
assert.equal(keptPhone.nextPhone, current.phone, "Untouched phone should be reported unchanged")

// Route wiring: the owner PATCH must scope, validate, and guard uniqueness.
const ownerClientRoute = readSource("src/app/api/studio/clients/[clientId]/route.ts")

assert.match(
  ownerClientRoute,
  /session\.user\.role !== "OWNER"/,
  "Client PATCH should stay owner-only"
)
assert.match(
  ownerClientRoute,
  /buildClientContactUpdate\(\{ body, current: existingClient \}\)/,
  "Client PATCH should build contact changes through the shared helper"
)
assert.match(
  ownerClientRoute,
  /if \(!contact\.ok\)[\s\S]*status: 400/,
  "Invalid contact details should return a 400"
)
assert.match(
  ownerClientRoute,
  /if \(contact\.emailChanged\)[\s\S]*id: \{ not: clientId \}[\s\S]*mode: "insensitive"/,
  "Email changes should be checked case-insensitively against other clients"
)
assert.match(
  ownerClientRoute,
  /studioId: session\.user\.studioId,[\s\S]*id: \{ not: clientId \}/,
  "The duplicate email check should be scoped to the owner studio"
)
assert.match(
  ownerClientRoute,
  /Another client at this studio already uses that email[\s\S]*status: 409/,
  "Duplicate emails should return a 409 conflict"
)
assert.match(
  ownerClientRoute,
  /code === "P2002"/,
  "A lost race on the unique index should be handled as a conflict"
)
assert.match(
  ownerClientRoute,
  /phone: contact\.nextPhone/,
  "Marketing consent should be evaluated against the resolved phone number"
)

// Page wiring: the profile card must offer an edit affordance and surface errors.
const clientProfilePage = readSource("src/app/(dashboard)/studio/clients/[clientId]/page.tsx")

assert.match(
  clientProfilePage,
  /const \[editingContact, setEditingContact\] = useState\(false\)/,
  "Client profile should track contact edit mode"
)
assert.match(
  clientProfilePage,
  /body: JSON\.stringify\(\{\s*firstName: contactDraft\.firstName,\s*lastName: contactDraft\.lastName,\s*email: contactDraft\.email,\s*phone: contactDraft\.phone,/,
  "Saving contact details should send the edited fields"
)
assert.match(
  clientProfilePage,
  /setContactError\(\s*contactUpdateError instanceof Error/,
  "Contact save failures should surface the server message"
)
assert.match(
  clientProfilePage,
  /This is the email the client signs in with/,
  "The email field should warn that it is the client login"
)
assert.match(
  clientProfilePage,
  /Removing the phone number will also turn off SMS marketing consent/,
  "Clearing a phone number should warn about SMS consent"
)

console.log("Client contact update logic passed")
