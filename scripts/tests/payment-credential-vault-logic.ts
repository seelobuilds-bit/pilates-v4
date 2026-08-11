import assert from "node:assert/strict"
import {
  InMemoryPaymentCredentialBackend,
  PaymentCredentialVaultError,
  PaymentProviderCredentialVault,
  deserializePaymentProviderCredentialPayload,
  formatPaymentCredentialRef,
  parsePaymentCredentialRef,
  serializePaymentProviderCredentialPayload,
  toPaymentCredentialPersistencePointer,
  toPublicPaymentCredentialSummary,
  validatePaymentProviderCredentialPayload,
  type PaymentCredentialSecretBackend,
} from "../../src/lib/payments/credential-vault"
import {
  PostgresVaultPaymentCredentialBackend,
  type SensitiveParameterizedSqlExecutor,
} from "../../src/lib/payments/postgres-vault-credential-backend"

const IDS = {
  first: "11111111-1111-4111-8111-111111111111",
  second: "22222222-2222-4222-8222-222222222222",
  third: "33333333-3333-4333-8333-333333333333",
}

const stripeSecret = "sk_live_this_must_never_leave_the_vault"
const stripeReplacementSecret = "sk_live_replacement_must_remain_private"
const stripePayload = {
  schemaVersion: 1,
  provider: "STRIPE",
  environment: "LIVE",
  authScheme: "API_KEY",
  secrets: {
    webhookSecret: "whsec_also_private",
    secretKey: stripeSecret,
  },
} as const

const canonical = serializePaymentProviderCredentialPayload(stripePayload)
assert.equal(
  canonical,
  serializePaymentProviderCredentialPayload({
    secrets: { secretKey: stripeSecret, webhookSecret: "whsec_also_private" },
    authScheme: "API_KEY",
    environment: "LIVE",
    provider: "STRIPE",
    schemaVersion: 1,
  })
)
assert.deepEqual(deserializePaymentProviderCredentialPayload(canonical), stripePayload)
assert.ok(Object.isFrozen(deserializePaymentProviderCredentialPayload(canonical)))
assert.ok(Object.isFrozen(deserializePaymentProviderCredentialPayload(canonical).secrets))

const supportedProviderPayloads = [
  stripePayload,
  { schemaVersion: 1, provider: "RYFT", environment: "LIVE", authScheme: "API_KEY", secrets: { apiKey: "ryft_private" } },
  { schemaVersion: 1, provider: "REVOLUT", environment: "SANDBOX", authScheme: "API_KEY", secrets: { apiKey: "revolut_private" } },
  { schemaVersion: 1, provider: "MOLLIE", environment: "LIVE", authScheme: "OAUTH2", secrets: { accessToken: "mollie_private" } },
  { schemaVersion: 1, provider: "SQUARE", environment: "LIVE", authScheme: "OAUTH2", secrets: { accessToken: "square_private" } },
  { schemaVersion: 1, provider: "PAYPAL", environment: "SANDBOX", authScheme: "KEY_PAIR", secrets: { clientId: "paypal_client", clientSecret: "paypal_private" } },
  { schemaVersion: 1, provider: "PAYPAL_BRAINTREE", environment: "LIVE", authScheme: "KEY_PAIR", secrets: { privateKey: "braintree_private", publicKey: "braintree_public_identifier" } },
  { schemaVersion: 1, provider: "CHECKOUT_COM", environment: "LIVE", authScheme: "API_KEY", secrets: { secretKey: "checkout_private" } },
  { schemaVersion: 1, provider: "ADYEN", environment: "LIVE", authScheme: "API_KEY", secrets: { apiKey: "adyen_private" } },
  { schemaVersion: 1, provider: "WORLDPAY", environment: "LIVE", authScheme: "BASIC", secrets: { password: "worldpay_private", username: "worldpay_user" } },
  {
    schemaVersion: 1,
    provider: "SUMUP",
    environment: "LIVE",
    authScheme: "OAUTH2",
    secrets: {
      accessToken: "sumup_private",
      accessTokenExpiresAt: "2030-01-01T12:00:00.000Z",
      clientId: "sumup_client",
      clientSecret: "sumup_client_secret",
      refreshToken: "sumup_refresh",
    },
  },
  { schemaVersion: 1, provider: "SUMUP", environment: "SANDBOX", authScheme: "API_KEY", secrets: { apiKey: "sumup_studio_api_key" } },
] as const
for (const payload of supportedProviderPayloads) {
  assert.doesNotThrow(() => validatePaymentProviderCredentialPayload(payload))
}

assert.doesNotThrow(() =>
  validatePaymentProviderCredentialPayload({
    schemaVersion: 1,
    provider: "SUMUP",
    environment: "SANDBOX",
    authScheme: "API_KEY",
    secrets: { apiKey: "sumup_studio_api_key" },
  })
)

assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      schemaVersion: 1,
      provider: "PAYPAL_BRAINTREE",
      environment: "LIVE",
      authScheme: "OAUTH2",
      secrets: { accessToken: "braintree_oauth_must_not_be_accepted" },
    }),
  PaymentCredentialVaultError,
  "Braintree OAuth cannot authenticate Current's key-pair webhook verification"
)

assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      ...stripePayload,
      leakedPublicConfig: { secretKey: stripeSecret },
    }),
  PaymentCredentialVaultError
)
assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      schemaVersion: 1,
      provider: "SQUARE",
      environment: "LIVE",
      authScheme: "OAUTH2",
      secrets: {
        accessToken: "oauth_private",
        accessTokenExpiresAt: "2030-01-01T12:00:00.000Z",
      },
    }),
  PaymentCredentialVaultError,
  "expiring Square OAuth credentials must include everything needed to refresh"
)
assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      ...stripePayload,
      secrets: { secretKey: stripeSecret, unexpectedToken: "private" },
    }),
  PaymentCredentialVaultError
)
assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      ...stripePayload,
      secrets: { secretKey: "\u0000private" },
    }),
  PaymentCredentialVaultError
)
assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      ...stripePayload,
      provider: "SQUARE",
    }),
  PaymentCredentialVaultError
)
assert.throws(
  () =>
    validatePaymentProviderCredentialPayload({
      schemaVersion: 1,
      provider: "SQUARE",
      environment: "LIVE",
      authScheme: "OAUTH2",
      secrets: {
        accessToken: "oauth_private",
        accessTokenExpiresAt: "not-a-canonical-date",
        clientId: "square_client",
        clientSecret: "square_client_secret",
        refreshToken: "square_refresh",
      },
    }),
  PaymentCredentialVaultError
)

const validRef = formatPaymentCredentialRef("postgres-vault", IDS.first)
assert.deepEqual(parsePaymentCredentialRef(validRef), {
  backend: "postgres-vault",
  id: IDS.first,
})
for (const invalid of [
  ` ${validRef}`,
  `${validRef} `,
  validRef.toUpperCase(),
  `https://example.test/${validRef}`,
  "pcv1:postgres-vault:not-a-uuid",
  "pcv2:postgres-vault:11111111-1111-4111-8111-111111111111",
]) {
  assert.throws(() => parsePaymentCredentialRef(invalid), PaymentCredentialVaultError)
}

const ids = [IDS.first, IDS.second, IDS.third]
const memoryBackend = new InMemoryPaymentCredentialBackend(() => {
  const id = ids.shift()
  if (!id) throw new Error("test id exhausted")
  return id
})
const vault = new PaymentProviderCredentialVault(memoryBackend)

async function testInMemoryLifecycle() {
  const stored = await vault.store(stripePayload)
  assert.equal(stored.credentialRef, `pcv1:memory:${IDS.first}`)
  assert.equal(stored.expiresAt, null)
  assert.equal(JSON.stringify(stored).includes(stripeSecret), false)

  const persistence = toPaymentCredentialPersistencePointer(stored)
  assert.deepEqual(persistence, {
    credentialRef: stored.credentialRef,
    authScheme: "API_KEY",
  })
  assert.equal(JSON.stringify(persistence).includes(stripeSecret), false)

  const publicSummary = toPublicPaymentCredentialSummary(stored)
  assert.deepEqual(publicSummary, {
    configured: true,
    provider: "STRIPE",
    environment: "LIVE",
    authScheme: "API_KEY",
  })
  assert.equal(JSON.stringify(publicSummary).includes("credentialRef"), false)
  assert.equal(JSON.stringify(publicSummary).includes(stripeSecret), false)

  const read = await vault.read(stored.credentialRef, {
    provider: "STRIPE",
    environment: "LIVE",
    authScheme: "API_KEY",
  })
  assert.equal(read.secrets.secretKey, stripeSecret)
  await assert.rejects(
    () => vault.read(stored.credentialRef, { provider: "RYFT" }),
    (error: unknown) => {
      assert.ok(error instanceof PaymentCredentialVaultError)
      assert.equal(error.code, "PAYMENT_CREDENTIAL_SCOPE_MISMATCH")
      assert.equal(JSON.stringify(error).includes(stripeSecret), false)
      return true
    }
  )

  const rotation = await vault.rotate({
    currentCredentialRef: stored.credentialRef,
    replacement: {
      ...stripePayload,
      secrets: { secretKey: stripeReplacementSecret },
    },
  })
  assert.equal(rotation.previousCredentialRef, stored.credentialRef)
  assert.equal(rotation.replacement.credentialRef, `pcv1:memory:${IDS.second}`)
  assert.equal((await vault.read(stored.credentialRef)).secrets.secretKey, stripeSecret)
  assert.equal(
    (await vault.read(rotation.replacement.credentialRef)).secrets.secretKey,
    stripeReplacementSecret
  )

  assert.deepEqual(await vault.revoke(stored.credentialRef), { revoked: true })
  assert.deepEqual(await vault.revoke(stored.credentialRef), { revoked: false })
  await assert.rejects(
    () => vault.read(stored.credentialRef),
    (error: unknown) =>
      error instanceof PaymentCredentialVaultError &&
      error.code === "PAYMENT_CREDENTIAL_NOT_FOUND"
  )

  const oauth = await vault.store({
    schemaVersion: 1,
    provider: "SQUARE",
    environment: "LIVE",
    authScheme: "OAUTH2",
    secrets: {
      accessToken: "old_access_token",
      accessTokenExpiresAt: "2026-08-05T12:00:00.000Z",
      clientId: "square_client",
      clientSecret: "square_client_secret",
      refreshToken: "old_refresh_token",
    },
  })
  assert.equal(oauth.expiresAt?.toISOString(), "2026-08-05T12:00:00.000Z")
  const refreshed = await vault.refreshOAuthCredentials({
    credentialRef: oauth.credentialRef,
    replacement: {
      schemaVersion: 1,
      provider: "SQUARE",
      environment: "LIVE",
      authScheme: "OAUTH2",
      secrets: {
        accessToken: "new_access_token",
        accessTokenExpiresAt: "2026-09-05T12:00:00.000Z",
        clientId: "square_client",
        clientSecret: "square_client_secret",
        refreshToken: "new_refresh_token",
      },
    },
  })
  assert.equal(refreshed.credentialRef, oauth.credentialRef)
  assert.equal(refreshed.expiresAt?.toISOString(), "2026-09-05T12:00:00.000Z")
  assert.equal((await vault.read(oauth.credentialRef)).secrets.accessToken, "new_access_token")
  await assert.rejects(
    () =>
      vault.refreshOAuthCredentials({
        credentialRef: rotation.replacement.credentialRef,
        replacement: {
          ...stripePayload,
          secrets: { secretKey: stripeReplacementSecret },
        },
      }),
    PaymentCredentialVaultError
  )
}

async function testBackendErrorRedaction() {
  const leakingBackend: PaymentCredentialSecretBackend = {
    kind: "memory",
    async create(serializedPayload) {
      throw new Error(`database rejected ${serializedPayload}`)
    },
    async read() {
      throw new Error(`read failed for ${stripeSecret}`)
    },
    async replace() {
      throw new Error(`replace failed for ${stripeSecret}`)
    },
    async revoke() {
      throw new Error(`revoke failed for ${stripeSecret}`)
    },
  }
  const leakingVault = new PaymentProviderCredentialVault(leakingBackend)
  const assertRedactedBackendFailure = async (operation: () => Promise<unknown>) => {
    await assert.rejects(operation, (error: unknown) => {
      assert.ok(error instanceof PaymentCredentialVaultError)
      const externalized = `${error.message}\n${JSON.stringify(error)}\n${error.stack}`
      assert.equal(externalized.includes(stripeSecret), false)
      assert.equal(externalized.includes(canonical), false)
      assert.equal(error.code, "PAYMENT_CREDENTIAL_BACKEND_FAILURE")
      return true
    })
  }
  await assertRedactedBackendFailure(() => leakingVault.store(stripePayload))
  await assertRedactedBackendFailure(() =>
    leakingVault.read(formatPaymentCredentialRef("memory", IDS.first))
  )
  await assertRedactedBackendFailure(() =>
    leakingVault.revoke(formatPaymentCredentialRef("memory", IDS.first))
  )
}

type SqlCall = { statement: string; parameters: readonly unknown[] }

async function testPostgresVaultBackend() {
  const calls: SqlCall[] = []
  let storedValue: string | null = null
  const sqlExecutor: SensitiveParameterizedSqlExecutor = {
    sensitiveValuesAreNeverLogged: true,
    async executeSensitive<Row>(statement: string, parameters: readonly unknown[]) {
      calls.push({ statement, parameters })
      let rows: unknown[] = []
      if (statement.includes("to_regclass")) rows = [{ available: true }]
      else if (statement.includes("create_secret")) {
        storedValue = parameters[0] as string
        rows = [{ id: IDS.first }]
      } else if (statement.includes("decrypted_secrets")) {
        rows = storedValue === null ? [] : [{ value: storedValue }]
      } else if (statement.includes("select exists")) {
        rows = [{ exists: storedValue !== null }]
      } else if (statement.includes("update_secret")) {
        storedValue = parameters[1] as string
        rows = [{ updated: true }]
      } else if (statement.includes("delete from vault.secrets")) {
        if (storedValue !== null) {
          storedValue = null
          rows = [{ id: IDS.first }]
        }
      }
      return { rows: rows as Row[] }
    },
  }

  const postgresBackend = new PostgresVaultPaymentCredentialBackend(
    sqlExecutor,
    () => IDS.second
  )
  assert.equal(await postgresBackend.isAvailable(), true)
  const availabilityCall = calls.find((call) => call.statement.includes("to_regclass"))
  assert.ok(availabilityCall)
  assert.match(
    availabilityCall.statement,
    /create_secret\(text,text,text,uuid\)/,
    "Vault 0.3.1 create signature must be accepted"
  )
  assert.match(
    availabilityCall.statement,
    /update_secret\(uuid,text,text,text,uuid\)/,
    "Vault 0.3.1 update signature must be accepted"
  )
  const id = await postgresBackend.create(canonical)
  assert.equal(id, IDS.first)
  assert.equal(await postgresBackend.read(id), canonical)
  assert.equal(await postgresBackend.replace(id, canonical), true)
  assert.equal(await postgresBackend.revoke(id), true)
  assert.equal(await postgresBackend.read(id), null)
  assert.equal(await postgresBackend.revoke(id), false)

  for (const call of calls) {
    assert.equal(call.statement.includes(stripeSecret), false)
    assert.equal(call.statement.includes("sk_live_"), false)
  }
  const createCall = calls.find(
    (call) => call.statement.includes("create_secret") && call.parameters.length === 3
  )
  assert.ok(createCall)
  assert.equal(createCall.parameters[0], canonical)

  assert.throws(
    () =>
      new PostgresVaultPaymentCredentialBackend({
        sensitiveValuesAreNeverLogged: false,
        async executeSensitive() {
          return { rows: [] }
        },
      } as unknown as SensitiveParameterizedSqlExecutor),
    (error: unknown) =>
      error instanceof PaymentCredentialVaultError &&
      error.code === "PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE"
  )
}

async function main() {
  await testInMemoryLifecycle()
  await testBackendErrorRedaction()
  await testPostgresVaultBackend()
  console.log("payment credential vault logic passed")
}

main().catch((error) => {
  // Test-only terminal reporting. Production vault code never logs backend errors or payloads.
  console.error(error instanceof Error ? error.message : "credential vault test failed")
  process.exit(1)
})
