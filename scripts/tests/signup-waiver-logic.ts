import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  SIGNUP_WAIVER_FIELDS,
  buildSignupWaiverPayload,
  pickSignupWaiverTemplate,
  unansweredSignupWaiverFields,
} from "../../src/lib/signup-waiver"

type Candidate = Parameters<typeof pickSignupWaiverTemplate>[0][number]
const template = (overrides: Partial<Candidate> & { id: string }): Candidate => ({
  type: "WAIVER",
  status: "PUBLISHED",
  isRequired: true,
  createdAt: "2026-09-01T10:00:00.000Z",
  ...overrides,
})

// --- Which waiver is used at sign-up ------------------------------------------------------
assert.equal(pickSignupWaiverTemplate([]), null)
assert.equal(
  pickSignupWaiverTemplate([
    template({ id: "draft", status: "DRAFT", createdAt: "2026-09-20T10:00:00.000Z" }),
    template({ id: "optional", isRequired: false, createdAt: "2026-09-20T10:00:00.000Z" }),
    template({ id: "health", type: "HEALTH_AND_SAFETY", createdAt: "2026-09-20T10:00:00.000Z" }),
    template({ id: "archived", status: "ARCHIVED", createdAt: "2026-09-20T10:00:00.000Z" }),
  ]),
  null,
  "only a published, required waiver can be the sign-up waiver"
)
// The most recently created one wins (creation order, not edit order), like getActiveStudioWaiver.
assert.equal(
  pickSignupWaiverTemplate([
    template({ id: "older", createdAt: "2026-09-01T10:00:00.000Z" }),
    template({ id: "newer", createdAt: "2026-09-10T10:00:00.000Z" }),
  ])?.id,
  "newer"
)
// Same creation time: the larger id wins, matching orderBy [createdAt desc, id desc].
assert.equal(
  pickSignupWaiverTemplate([template({ id: "a" }), template({ id: "b" })])?.id,
  "b"
)

// --- Questions the tick box can and can't answer ---------------------------------------------
assert.deepEqual(
  unansweredSignupWaiverFields({
    schema: {
      fields: [
        { id: "name", label: "Full legal name", type: "text" },
        { id: "sig", label: "Signature", type: "signature" },
        { id: "date", label: "Date signed", type: "signed_date" },
        { id: "agree", label: "I agree", type: "checkbox" },
      ],
    },
  }).map((field) => field.label),
  ["Full legal name"]
)
assert.deepEqual(unansweredSignupWaiverFields({ schema: { fields: SIGNUP_WAIVER_FIELDS } }), [])

// --- What gets saved -------------------------------------------------------------------------
const created = buildSignupWaiverPayload({ title: "  Terms & Conditions and Waiver ", content: " Wording " })
assert.equal(created.title, "Terms & Conditions and Waiver")
assert.equal(created.content, "Wording")
assert.equal(created.type, "WAIVER")
assert.equal(created.status, "PUBLISHED")
assert.equal(created.isRequired, true)
assert.equal(created.profileVisible, true)
assert.deepEqual(created.schema.fields.map((field) => field.type), ["signature", "signed_date"])

const existing = {
  description: "Kept",
  contactName: "Front desk",
  contactEmail: "desk@example.com",
  contactPhone: "",
  profileVisible: false,
  schema: { version: 1, fields: [{ id: "name", label: "Full legal name", type: "text" as const, required: true }] },
}
const kept = buildSignupWaiverPayload({ title: "T", content: "New wording", existing, replaceFields: false })
assert.equal(kept.description, "Kept")
assert.equal(kept.contactName, "Front desk")
assert.equal(kept.profileVisible, false)
assert.deepEqual(kept.schema.fields.map((field) => field.label), ["Full legal name"], "editing keeps the waiver's own questions")
const replaced = buildSignupWaiverPayload({ title: "T", content: "New wording", existing, replaceFields: true })
assert.deepEqual(replaced.schema.fields.map((field) => field.type), ["signature", "signed_date"])
assert.equal(replaced.contactName, "Front desk", "replacing questions keeps the rest of the waiver")

// --- Wiring guards: the settings page and the booking page agree ----------------------------------
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")
const server = read("src/lib/studio-waiver.ts")
assert.match(
  server,
  /where: \{ studioId, type: "WAIVER", status: "PUBLISHED", isRequired: true, deletedAt: null \}[\s\S]{0,200}orderBy: \[\{ createdAt: "desc" \}, \{ id: "desc" \}\]/,
  "the booking page's waiver rule must match pickSignupWaiverTemplate"
)
// The tick box answers exactly the question types the settings page treats as answered.
assert.match(server, /field\.type === "checkbox"[\s\S]*field\.type === "signature"[\s\S]*field\.type === "signed_date"/)
const panel = read("src/components/clients/client-forms-panel.tsx")
assert.match(panel, /pickSignupWaiverTemplate\(templates\)/)
assert.match(panel, /buildSignupWaiverPayload\(\{/)
assert.match(panel, /Used at sign-up/)

console.log("Sign-up waiver logic: ok")
