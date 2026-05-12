import assert from "node:assert/strict"
import {
  buildSignedFormEvidenceHeaders,
  buildSignedFormEvidenceHash,
  stableJsonStringify,
  verifySignedFormEvidenceHash,
} from "../../src/lib/form-evidence"

function run() {
  const evidenceA = {
    requestId: "req_1",
    client: { firstName: "Ada", lastName: "Lovelace" },
    submission: {
      answers: {
        b: "second",
        a: "first",
      },
      signedAt: "2026-05-12T10:00:00.000Z",
    },
  }
  const evidenceB = {
    submission: {
      signedAt: "2026-05-12T10:00:00.000Z",
      answers: {
        a: "first",
        b: "second",
      },
    },
    client: { lastName: "Lovelace", firstName: "Ada" },
    requestId: "req_1",
  }

  assert.equal(stableJsonStringify(evidenceA), stableJsonStringify(evidenceB))

  const expectedHash = buildSignedFormEvidenceHash(evidenceA)
  assert.equal(buildSignedFormEvidenceHash(evidenceB), expectedHash)

  const valid = verifySignedFormEvidenceHash(evidenceA, expectedHash)
  assert.equal(valid.verified, true)
  assert.equal(valid.actualHash, expectedHash)

  const tampered = verifySignedFormEvidenceHash(
    {
      ...evidenceA,
      submission: {
        ...evidenceA.submission,
        signedAt: "2026-05-12T11:00:00.000Z",
      },
    },
    expectedHash
  )
  assert.equal(tampered.verified, false)
  assert.notEqual(tampered.actualHash, expectedHash)

  const missing = verifySignedFormEvidenceHash(evidenceA, null)
  assert.equal(missing.verified, false)
  assert.equal(missing.actualHash, null)

  const headers = buildSignedFormEvidenceHeaders()
  assert.equal(headers["Cache-Control"], "private, no-store, max-age=0")
  assert.match(headers["Content-Disposition"], /signed-form-evidence\.json/)
  assert.equal(headers["X-Content-Type-Options"], "nosniff")
  assert.equal(headers["X-Robots-Tag"], "noindex, noarchive")

  console.log("Forms evidence logic passed")
}

run()
