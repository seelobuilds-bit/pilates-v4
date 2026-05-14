import assert from "node:assert/strict"
import {
  buildSignedFormEvidencePdfArtifactReference,
  buildSignedFormEvidencePdfObjectPath,
} from "../../src/lib/form-evidence-storage"

const artifactPath = buildSignedFormEvidencePdfObjectPath({
  studioId: "studio_123",
  requestId: "request_456",
  evidenceHash: "abcdef1234567890",
})

assert.equal(artifactPath, "studio/studio_123/forms/request_456/signed-evidence-abcdef123456.pdf")

const artifact = buildSignedFormEvidencePdfArtifactReference({
  studioId: "studio_123",
  requestId: "request_456",
  evidenceHash: "abcdef1234567890",
  bucket: "private-bucket",
})

assert.equal(artifact.bucket, "private-bucket")
assert.equal(artifact.path, artifactPath)
assert.equal(
  artifact.url,
  "/api/media?bucket=private-bucket&path=studio%2Fstudio_123%2Fforms%2Frequest_456%2Fsigned-evidence-abcdef123456.pdf"
)

console.log("Forms evidence storage logic passed.")
