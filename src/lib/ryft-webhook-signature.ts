import { createHmac, timingSafeEqual } from "node:crypto"

const HEX_SIGNATURE = /^[0-9a-f]{64}$/i
const BASE64_SIGNATURE = /^[A-Za-z0-9+/]{43}=$/

function decodeSignature(value: string): Buffer | null {
  const normalized = value.trim().replace(/^sha256=/i, "")
  if (HEX_SIGNATURE.test(normalized)) return Buffer.from(normalized, "hex")
  if (BASE64_SIGNATURE.test(normalized)) return Buffer.from(normalized, "base64")
  return null
}

export function computeRyftWebhookSignature(rawBody: string | Buffer, secret: string) {
  return createHmac("sha256", secret).update(rawBody).digest("hex")
}

export function verifyRyftWebhookSignature(input: {
  rawBody: string | Buffer
  signature: string | null | undefined
  secrets: readonly string[]
}) {
  if (!input.signature) return false
  const supplied = decodeSignature(input.signature)
  if (!supplied) return false

  for (const secret of input.secrets) {
    if (!secret) continue
    const expected = createHmac("sha256", secret).update(input.rawBody).digest()
    if (supplied.length === expected.length && timingSafeEqual(supplied, expected)) return true
  }

  return false
}
