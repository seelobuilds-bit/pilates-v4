import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import {
  PaymentCredentialVaultError,
  type PaymentCredentialSecretBackend,
} from "./credential-vault"

const ENVELOPE_VERSION = "pcvenc1"
const ENVELOPE_AAD = Buffer.from("current:payment-provider-credentials:v1", "utf8")
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,48}$/
const ENVELOPE_PATTERN = /^pcvenc1:([A-Za-z0-9_-]{1,48}):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/

export type PaymentCredentialEncryptionKeyring = Readonly<{
  activeKeyId: string
  keys: Readonly<Record<string, Uint8Array>>
}>

function backendFailure(): never {
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_FAILURE")
}

function decodeKey(value: unknown) {
  if (typeof value !== "string" || !value.trim()) backendFailure()
  let decoded: Buffer
  try {
    decoded = Buffer.from(value, "base64")
  } catch {
    backendFailure()
  }
  if (decoded.length !== 32) backendFailure()
  return decoded
}

export function parsePaymentCredentialEncryptionKeyring(value: unknown) {
  if (typeof value !== "string" || !value.trim()) {
    throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE")
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    backendFailure()
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) backendFailure()
  const record = parsed as Record<string, unknown>
  if (typeof record.activeKeyId !== "string" || !KEY_ID_PATTERN.test(record.activeKeyId)) {
    backendFailure()
  }
  if (!record.keys || typeof record.keys !== "object" || Array.isArray(record.keys)) backendFailure()
  const rawKeys = record.keys as Record<string, unknown>
  const keyIds = Object.keys(rawKeys)
  if (keyIds.length === 0 || keyIds.length > 16 || keyIds.some((key) => !KEY_ID_PATTERN.test(key))) {
    backendFailure()
  }
  const keys: Record<string, Uint8Array> = {}
  for (const keyId of keyIds) keys[keyId] = decodeKey(rawKeys[keyId])
  if (!keys[record.activeKeyId]) backendFailure()
  return Object.freeze({ activeKeyId: record.activeKeyId, keys: Object.freeze(keys) })
}

function encode(value: Uint8Array) {
  return Buffer.from(value).toString("base64url")
}

function decode(value: string) {
  try {
    return Buffer.from(value, "base64url")
  } catch {
    backendFailure()
  }
}

export class AesGcmEncryptedPaymentCredentialBackend
  implements PaymentCredentialSecretBackend
{
  readonly kind: PaymentCredentialSecretBackend["kind"]

  constructor(
    private readonly backend: PaymentCredentialSecretBackend,
    private readonly keyring: PaymentCredentialEncryptionKeyring
  ) {
    this.kind = backend.kind
    if (!KEY_ID_PATTERN.test(keyring.activeKeyId) || !keyring.keys[keyring.activeKeyId]) {
      backendFailure()
    }
    for (const key of Object.values(keyring.keys)) {
      if (key.byteLength !== 32) backendFailure()
    }
  }

  async create(serializedPayload: string) {
    return this.backend.create(this.encrypt(serializedPayload))
  }

  async read(id: string) {
    const envelope = await this.backend.read(id)
    return envelope === null ? null : this.decrypt(envelope)
  }

  async replace(id: string, serializedPayload: string) {
    return this.backend.replace(id, this.encrypt(serializedPayload))
  }

  async revoke(id: string) {
    return this.backend.revoke(id)
  }

  private encrypt(serializedPayload: string) {
    try {
      const keyId = this.keyring.activeKeyId
      const key = this.keyring.keys[keyId]
      const iv = randomBytes(12)
      const cipher = createCipheriv("aes-256-gcm", key, iv)
      cipher.setAAD(ENVELOPE_AAD)
      const ciphertext = Buffer.concat([
        cipher.update(serializedPayload, "utf8"),
        cipher.final(),
      ])
      const tag = cipher.getAuthTag()
      return [ENVELOPE_VERSION, keyId, encode(iv), encode(tag), encode(ciphertext)].join(":")
    } catch {
      backendFailure()
    }
  }

  private decrypt(envelope: string) {
    const match = ENVELOPE_PATTERN.exec(envelope)
    if (!match) backendFailure()
    const [, keyId, encodedIv, encodedTag, encodedCiphertext] = match
    const key = this.keyring.keys[keyId]
    if (!key) backendFailure()
    try {
      const iv = decode(encodedIv)
      const tag = decode(encodedTag)
      const ciphertext = decode(encodedCiphertext)
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) backendFailure()
      const decipher = createDecipheriv("aes-256-gcm", key, iv)
      decipher.setAAD(ENVELOPE_AAD)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8")
    } catch (error) {
      if (error instanceof PaymentCredentialVaultError) throw error
      backendFailure()
    }
  }
}
