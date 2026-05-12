import assert from "node:assert/strict"
import {
  buildSignedFormEvidenceHeaders,
  buildSignedFormEvidenceHash,
  buildSignedFormEvidencePdf,
  buildSignedFormPdfHeaders,
  resolveSignedFormEvidenceVerificationInput,
  stableJsonStringify,
  verifySignedFormEvidenceHash,
  verifySignedFormEvidenceInput,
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

  const exportedWrapper = {
    verification: { expectedHash },
    evidence: evidenceB,
  }
  const wrapperInput = resolveSignedFormEvidenceVerificationInput(exportedWrapper)
  assert.deepEqual(wrapperInput.evidence, evidenceB)
  assert.equal(wrapperInput.expectedHash, expectedHash)
  assert.equal(verifySignedFormEvidenceInput(exportedWrapper).verification.verified, true)

  const rawInput = verifySignedFormEvidenceInput({
    expectedHash,
    ...evidenceA,
  })
  assert.equal(rawInput.verification.verified, true)

  const headers = buildSignedFormEvidenceHeaders()
  assert.equal(headers["Cache-Control"], "private, no-store, max-age=0")
  assert.match(headers["Content-Disposition"], /signed-form-evidence\.json/)
  assert.equal(headers["X-Content-Type-Options"], "nosniff")
  assert.equal(headers["X-Robots-Tag"], "noindex, noarchive")

  const pdfHeaders = buildSignedFormPdfHeaders(expectedHash)
  assert.equal(pdfHeaders["Content-Type"], "application/pdf")
  assert.match(pdfHeaders["Content-Disposition"], new RegExp(expectedHash.slice(0, 12)))

  const pdf = buildSignedFormEvidencePdf(evidenceA, expectedHash)
  assert.equal(pdf.subarray(0, 8).toString("utf8"), "%PDF-1.4")
  assert.match(pdf.toString("utf8"), /Evidence hash/)
  assert.match(pdf.toString("utf8"), /Ada Lovelace/)

  console.log("Forms evidence logic passed")
}

run()
