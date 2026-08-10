import { randomUUID } from "node:crypto"
import {
  PaymentCredentialVaultError,
  assertPaymentCredentialBackendId,
  type PaymentCredentialSecretBackend,
} from "./credential-vault"

export type SensitiveSqlResult<Row> = Readonly<{
  rows: readonly Row[]
}>

/**
 * The executor implementation must bind values separately from the SQL statement and must not
 * emit SQL parameters to application, ORM, proxy, or database logs. Supabase specifically
 * requires statement logging to be disabled when Vault functions receive plaintext secrets.
 */
export interface SensitiveParameterizedSqlExecutor {
  readonly sensitiveValuesAreNeverLogged: true
  executeSensitive<Row>(
    statement: string,
    parameters: readonly unknown[]
  ): Promise<SensitiveSqlResult<Row>>
}

const AVAILABILITY_SQL = `
select (
  to_regclass('vault.secrets') is not null
  and to_regclass('vault.decrypted_secrets') is not null
  and (
    to_regprocedure('vault.create_secret(text,text,text)') is not null
    or to_regprocedure('vault.create_secret(text,text,text,uuid)') is not null
  )
  and (
    to_regprocedure('vault.update_secret(uuid,text,text,text)') is not null
    or to_regprocedure('vault.update_secret(uuid,text,text,text,uuid)') is not null
  )
) as available
`

const CREATE_SQL = `
select vault.create_secret($1::text, $2::text, $3::text)::text as id
`

const READ_SQL = `
select decrypted_secret as value
from vault.decrypted_secrets
where id = $1::uuid
limit 1
`

const EXISTS_SQL = `
select exists(select 1 from vault.secrets where id = $1::uuid) as exists
`

const REPLACE_SQL = `
with applied as materialized (
  select vault.update_secret($1::uuid, $2::text, null, $3::text) as ignored
)
select true as updated
from applied
`

const REVOKE_SQL = `
delete from vault.secrets
where id = $1::uuid
returning id::text as id
`

function unavailable(): never {
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE")
}

function backendFailure(): never {
  throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_FAILURE")
}

export class PostgresVaultPaymentCredentialBackend
  implements PaymentCredentialSecretBackend
{
  readonly kind = "postgres-vault" as const

  constructor(
    private readonly executor: SensitiveParameterizedSqlExecutor,
    private readonly nameFactory: () => string = randomUUID
  ) {
    if (executor?.sensitiveValuesAreNeverLogged !== true) unavailable()
  }

  async isAvailable() {
    try {
      const result = await this.executor.executeSensitive<{ available: boolean }>(
        AVAILABILITY_SQL,
        []
      )
      return result.rows.length === 1 && result.rows[0].available === true
    } catch {
      return false
    }
  }

  async assertAvailable() {
    if (!(await this.isAvailable())) unavailable()
  }

  async create(serializedPayload: string) {
    const name = `current-payment-credential-${assertPaymentCredentialBackendId(
      this.nameFactory()
    )}`
    try {
      const result = await this.executor.executeSensitive<{ id: string }>(CREATE_SQL, [
        serializedPayload,
        name,
        "Current payment provider credential",
      ])
      if (result.rows.length !== 1) backendFailure()
      return assertPaymentCredentialBackendId(result.rows[0].id)
    } catch (error) {
      if (error instanceof PaymentCredentialVaultError) throw error
      backendFailure()
    }
  }

  async read(id: string) {
    const credentialId = assertPaymentCredentialBackendId(id)
    try {
      const result = await this.executor.executeSensitive<{ value: string }>(READ_SQL, [
        credentialId,
      ])
      if (result.rows.length === 0) return null
      if (result.rows.length !== 1 || typeof result.rows[0].value !== "string") {
        backendFailure()
      }
      return result.rows[0].value
    } catch (error) {
      if (error instanceof PaymentCredentialVaultError) throw error
      backendFailure()
    }
  }

  async replace(id: string, serializedPayload: string) {
    const credentialId = assertPaymentCredentialBackendId(id)
    try {
      const existence = await this.executor.executeSensitive<{ exists: boolean }>(EXISTS_SQL, [
        credentialId,
      ])
      if (existence.rows.length !== 1) backendFailure()
      if (existence.rows[0].exists !== true) return false
      const result = await this.executor.executeSensitive<{ updated: boolean }>(REPLACE_SQL, [
        credentialId,
        serializedPayload,
        "Current payment provider credential (OAuth token refreshed)",
      ])
      if (result.rows.length !== 1 || result.rows[0].updated !== true) backendFailure()
      return true
    } catch (error) {
      if (error instanceof PaymentCredentialVaultError) throw error
      backendFailure()
    }
  }

  async revoke(id: string) {
    const credentialId = assertPaymentCredentialBackendId(id)
    try {
      const result = await this.executor.executeSensitive<{ id: string }>(REVOKE_SQL, [
        credentialId,
      ])
      if (result.rows.length > 1) backendFailure()
      return result.rows.length === 1
    } catch (error) {
      if (error instanceof PaymentCredentialVaultError) throw error
      backendFailure()
    }
  }
}
