import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { PrismaClient } from "@prisma/client"
import {
  AesGcmEncryptedPaymentCredentialBackend,
} from "../../src/lib/payments/encrypted-credential-backend"
import {
  PostgresVaultPaymentCredentialBackend,
  type SensitiveParameterizedSqlExecutor,
} from "../../src/lib/payments/postgres-vault-credential-backend"

const STAGING_PROJECT_REFERENCE = "qedkwzakvnbwqpcnxtah"
const PRODUCTION_PROJECT_REFERENCE = "bjbnhzniewdbzmwiuank"

function requireStagingDatabase() {
  assert.equal(
    process.env.PAYMENT_PROVIDER_STAGING_VAULT_TEST,
    "true",
    "Set PAYMENT_PROVIDER_STAGING_VAULT_TEST=true for this staging-only Vault test"
  )
  const raw = process.env.DATABASE_URL
  assert.ok(raw, "DATABASE_URL is required")
  const url = new URL(raw)
  const identity = `${url.hostname}.${decodeURIComponent(url.username)}`
  assert.ok(
    identity.includes(STAGING_PROJECT_REFERENCE),
    "The Vault test requires the named staging Supabase project"
  )
  assert.equal(
    identity.includes(PRODUCTION_PROJECT_REFERENCE),
    false,
    "The Vault test refuses the production Supabase project"
  )
}

async function main() {
  requireStagingDatabase()
  const prisma = new PrismaClient()
  const executor: SensitiveParameterizedSqlExecutor = {
    sensitiveValuesAreNeverLogged: true,
    async executeSensitive<Row>(statement: string, parameters: readonly unknown[]) {
      const rows = await prisma.$queryRawUnsafe<Row[]>(statement, ...parameters)
      return { rows }
    },
  }
  const postgresBackend = new PostgresVaultPaymentCredentialBackend(executor)
  const encryptedBackend = new AesGcmEncryptedPaymentCredentialBackend(
    postgresBackend,
    {
      activeKeyId: "staging_roundtrip",
      keys: { staging_roundtrip: randomBytes(32) },
    }
  )
  let createdId: string | null = null
  let checkpoint = "availability"

  try {
    assert.equal(await postgresBackend.isAvailable(), true)
    const original = JSON.stringify({
      testOnly: true,
      version: 1,
      nonce: randomUUID(),
    })
    const replacement = JSON.stringify({
      testOnly: true,
      version: 2,
      nonce: randomUUID(),
    })

    checkpoint = "create"
    createdId = await encryptedBackend.create(original)
    checkpoint = "initial read"
    assert.equal(await encryptedBackend.read(createdId), original)
    checkpoint = "update"
    assert.equal(await encryptedBackend.replace(createdId, replacement), true)
    checkpoint = "replacement read"
    assert.equal(await encryptedBackend.read(createdId), replacement)
    checkpoint = "delete"
    assert.equal(await encryptedBackend.revoke(createdId), true)
    checkpoint = "deleted read"
    assert.equal(await encryptedBackend.read(createdId), null)
    checkpoint = "idempotent delete"
    assert.equal(await encryptedBackend.revoke(createdId), false)
    createdId = null

    console.log(
      "staging Vault encrypted create/read/update/delete round trip passed with no retained test secret"
    )
  } catch {
    throw new Error(`staging Vault round trip failed at ${checkpoint}`)
  } finally {
    if (createdId) {
      try {
        await postgresBackend.revoke(createdId)
      } catch {
        // Preserve the original failure. The fixed test-only Vault name can be
        // audited independently if emergency cleanup is ever required.
      }
    }
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  const message = error instanceof Error
    ? error.message
    : "staging Vault round trip failed"
  console.error(`${message}; no secret material was exposed`)
  process.exitCode = 1
})
