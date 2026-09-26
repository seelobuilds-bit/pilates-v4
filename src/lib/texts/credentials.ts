import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import {
  parsePaymentCredentialEncryptionKeyring,
  type PaymentCredentialEncryptionKeyring,
} from "../payments/encrypted-credential-backend"

// A studio's Twilio Auth Token is stored encrypted with the same keyring as the payment provider
// credentials (PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING), in its own envelope. The studio id
// is part of what is sealed, so a token copied onto another studio's row will not open.

const ENVELOPE_VERSION = "smsenc1"
const ENVELOPE_PATTERN = /^smsenc1:([A-Za-z0-9_-]{1,48}):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/

export class TextCredentialStorageError extends Error {
  constructor() {
    super("Secure storage for texting passwords is not set up on this server.")
  }
}

function additionalData(studioId: string) {
  return Buffer.from(`current:studio-sms-credentials:v1:${studioId}`, "utf8")
}

function loadKeyring(keyring?: PaymentCredentialEncryptionKeyring) {
  if (keyring) return keyring
  try {
    return parsePaymentCredentialEncryptionKeyring(process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING)
  } catch {
    throw new TextCredentialStorageError()
  }
}

export function textCredentialStorageReady() {
  try {
    loadKeyring()
    return true
  } catch {
    return false
  }
}

export function isTextCredentialEnvelope(value: string | null | undefined) {
  return Boolean(value && ENVELOPE_PATTERN.test(value))
}

export function encryptStudioTextToken(studioId: string, token: string, keyring?: PaymentCredentialEncryptionKeyring) {
  const ring = loadKeyring(keyring)
  const key = ring.keys[ring.activeKeyId]
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(additionalData(studioId))
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()])
  return [ENVELOPE_VERSION, ring.activeKeyId, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(":")
}

/** The token, or null when the stored value is missing, not an envelope, or will not open here. */
export function decryptStudioTextToken(studioId: string, envelope: string | null | undefined, keyring?: PaymentCredentialEncryptionKeyring) {
  const match = envelope ? ENVELOPE_PATTERN.exec(envelope) : null
  if (!match) return null
  const [, keyId, encodedIv, encodedTag, encodedCiphertext] = match
  let ring: PaymentCredentialEncryptionKeyring
  try {
    ring = loadKeyring(keyring)
  } catch {
    return null
  }
  const key = ring.keys[keyId]
  if (!key) return null
  try {
    const iv = Buffer.from(encodedIv, "base64url")
    const tag = Buffer.from(encodedTag, "base64url")
    const ciphertext = Buffer.from(encodedCiphertext, "base64url")
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null
    const decipher = createDecipheriv("aes-256-gcm", key, iv)
    decipher.setAAD(additionalData(studioId))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}
