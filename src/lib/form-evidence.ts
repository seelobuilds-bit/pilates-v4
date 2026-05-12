import { createHash } from "crypto"

export function stableJsonStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJsonStringify(entry)).join(",")}]`
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJsonStringify((value as Record<string, unknown>)[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

export function buildSignedFormEvidenceHash(evidence: unknown) {
  return createHash("sha256").update(stableJsonStringify(evidence)).digest("hex")
}

export function verifySignedFormEvidenceHash(evidence: unknown, expectedHash: string | null | undefined) {
  if (!expectedHash) {
    return {
      verified: false,
      actualHash: null,
      expectedHash: expectedHash || null,
    }
  }

  const actualHash = buildSignedFormEvidenceHash(evidence)
  return {
    verified: actualHash === expectedHash,
    actualHash,
    expectedHash,
  }
}

export function buildSignedFormEvidenceHeaders() {
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Disposition": "attachment; filename=\"signed-form-evidence.json\"",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, noarchive",
  }
}
