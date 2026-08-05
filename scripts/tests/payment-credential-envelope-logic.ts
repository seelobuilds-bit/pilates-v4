import assert from "node:assert/strict"
import {
  InMemoryPaymentCredentialBackend,
  PaymentCredentialVaultError,
  PaymentProviderCredentialVault,
} from "../../src/lib/payments/credential-vault"
import {
  AesGcmEncryptedPaymentCredentialBackend,
  parsePaymentCredentialEncryptionKeyring,
} from "../../src/lib/payments/encrypted-credential-backend"

const firstKey = Buffer.alloc(32, 1).toString("base64")
const secondKey = Buffer.alloc(32, 2).toString("base64")
const keyring = parsePaymentCredentialEncryptionKeyring(JSON.stringify({
  activeKeyId: "key-2026-08",
  keys: {
    "key-2026-07": firstKey,
    "key-2026-08": secondKey,
  },
}))
assert.equal(keyring.activeKeyId, "key-2026-08")
assert.throws(
  () => parsePaymentCredentialEncryptionKeyring(JSON.stringify({ activeKeyId: "missing", keys: {} })),
  PaymentCredentialVaultError
)

const id = "018fcd97-6bee-7d51-8e77-413b9bc06c35"
const rawBackend = new InMemoryPaymentCredentialBackend(() => id)
let persistedValue = ""
const observingBackend = {
  kind: rawBackend.kind,
  async create(value: string) {
    persistedValue = value
    return rawBackend.create(value)
  },
  read: (backendId: string) => rawBackend.read(backendId),
  replace: (backendId: string, value: string) => {
    persistedValue = value
    return rawBackend.replace(backendId, value)
  },
  revoke: (backendId: string) => rawBackend.revoke(backendId),
}
const vault = new PaymentProviderCredentialVault(
  new AesGcmEncryptedPaymentCredentialBackend(observingBackend, keyring)
)

async function main() {
  const stored = await vault.store({
    schemaVersion: 1,
    provider: "STRIPE",
    environment: "SANDBOX",
    authScheme: "API_KEY",
    secrets: { secretKey: "sk_test_super_secret" },
  })
  assert.match(persistedValue, /^pcvenc1:key-2026-08:/)
  assert.equal(persistedValue.includes("sk_test_super_secret"), false)

  const resolved = await vault.read(stored.credentialRef, {
    provider: "STRIPE",
    environment: "SANDBOX",
  })
  assert.equal(resolved.secrets.secretKey, "sk_test_super_secret")

  const envelopeParts = persistedValue.split(":")
  envelopeParts[4] = `${envelopeParts[4][0] === "A" ? "B" : "A"}${envelopeParts[4].slice(1)}`
  const tampered = envelopeParts.join(":")
  await rawBackend.replace(id, tampered)
  await assert.rejects(() => vault.read(stored.credentialRef), PaymentCredentialVaultError)

  console.log("payment credential envelope encryption logic passed")
}

void main()
