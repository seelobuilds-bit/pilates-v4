import { Buffer } from "node:buffer"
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

export function resolveSignedFormEvidenceVerificationInput(input: unknown) {
  const root = asRecord(input)
  const verification = asRecord(root.verification)
  const expectedHash =
    stringValue(root.expectedHash) ||
    stringValue(root.signedEvidenceHash) ||
    stringValue(root.evidenceHash) ||
    stringValue(verification.expectedHash) ||
    null
  const evidence = Object.prototype.hasOwnProperty.call(root, "evidence")
    ? root.evidence
    : Object.fromEntries(
        Object.entries(root).filter(
          ([key]) => !["expectedHash", "signedEvidenceHash", "evidenceHash", "verification"].includes(key)
        )
      )

  return {
    evidence,
    expectedHash,
  }
}

export function verifySignedFormEvidenceInput(input: unknown) {
  const { evidence, expectedHash } = resolveSignedFormEvidenceVerificationInput(input)
  return {
    evidence,
    verification: verifySignedFormEvidenceHash(evidence, expectedHash),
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

export function buildSignedFormPdfHeaders(evidenceHash: string) {
  const shortHash = evidenceHash.slice(0, 12) || "unverified"
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Disposition": `attachment; filename="signed-form-evidence-${shortHash}.pdf"`,
    "Content-Type": "application/pdf",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, noarchive",
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function stringValue(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return stableJsonStringify(value)
}

function pdfEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
}

function wrapLine(line: string, width = 92): string[] {
  const normalized = line.replace(/\s+/g, " ").trim()
  if (normalized.length <= width) return [normalized]

  const words = normalized.split(" ")
  const lines: string[] = []
  let current = ""

  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (next.length > width && current) {
      lines.push(current)
      current = word
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
  return lines
}

function buildEvidencePdfLines(evidence: unknown, evidenceHash: string): string[] {
  const root = asRecord(evidence)
  const studio = asRecord(root.studio)
  const client = asRecord(root.client)
  const templateSnapshot = asRecord(root.templateSnapshot)
  const submission = asRecord(root.submission)
  const answers = asRecord(submission.answers)

  const clientName = [client.firstName, client.lastName].map(stringValue).filter(Boolean).join(" ")
  const lines = [
    "Signed Form Evidence",
    `Evidence hash: ${evidenceHash}`,
    `Request ID: ${stringValue(root.requestId)}`,
    `Template: ${stringValue(templateSnapshot.title)}`,
    `Studio: ${stringValue(studio.name)}`,
    `Client: ${clientName || stringValue(client.id)}`,
    `Client email: ${stringValue(client.email) || "Not recorded"}`,
    `Signature name: ${stringValue(submission.signatureName) || "Not recorded"}`,
    ...(stringValue(submission.signatureMethod) === "ACCOUNT_NAME_TICK"
      ? ["Signature method: ticked to agree; name taken from the customer's account (not typed)"]
      : []),
    `Submitted at: ${stringValue(submission.submittedAt) || "Not recorded"}`,
    `Signed at: ${stringValue(submission.signedAt) || "Not recorded"}`,
    `Generated at: ${stringValue(root.generatedAt) || "Not recorded"}`,
    "",
    "Answers",
  ]

  const answerEntries = Object.entries(answers)
  if (answerEntries.length === 0) {
    lines.push("No answer fields were recorded.")
  } else {
    for (const [key, value] of answerEntries) {
      lines.push(`${key}: ${stringValue(value)}`)
    }
  }

  lines.push("")
  lines.push("Verification")
  lines.push("Verify this PDF against the JSON evidence export. Any changed answer, signature, timestamp, client, studio, or template snapshot changes the evidence hash.")

  return lines.flatMap((line) => (line ? wrapLine(line) : [""]))
}

export function buildSignedFormEvidencePdf(evidence: unknown, evidenceHash: string): Buffer {
  const lines = buildEvidencePdfLines(evidence, evidenceHash).slice(0, 58)
  const content = [
    "BT",
    "/F1 10 Tf",
    "50 792 Td",
    "14 TL",
    ...lines.map((line) => `(${pdfEscape(line)}) Tj T*`),
    "ET",
  ].join("\n")

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`,
  ]

  let pdf = "%PDF-1.4\n"
  const offsets: number[] = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })

  const xrefOffset = Buffer.byteLength(pdf, "utf8")
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += "0000000000 65535 f \n"
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

  return Buffer.from(pdf, "utf8")
}
