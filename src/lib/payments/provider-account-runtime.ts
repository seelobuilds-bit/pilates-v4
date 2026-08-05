import type { PrismaClient } from "@prisma/client"
import { db } from "@/lib/db"
import { BraintreePaymentProviderAdapter } from "./adapters/braintree"
import { CheckoutComPaymentProviderAdapter } from "./adapters/checkout-com"
import { AdyenPaymentProviderAdapter } from "./adapters/adyen"
import { MolliePaymentProviderAdapter } from "./adapters/mollie"
import { RevolutPaymentProviderAdapter } from "./adapters/revolut"
import { RyftPaymentProviderAdapter } from "./adapters/ryft"
import { SquarePaymentProviderAdapter } from "./adapters/square"
import { StripePaymentProviderAdapter } from "./adapters/stripe"
import { SumUpPaymentProviderAdapter } from "./adapters/sumup"
import { WorldpayPaymentProviderAdapter } from "./adapters/worldpay"
import {
  PaymentCredentialVaultError,
  PaymentProviderCredentialVault,
} from "./credential-vault"
import {
  AesGcmEncryptedPaymentCredentialBackend,
  parsePaymentCredentialEncryptionKeyring,
} from "./encrypted-credential-backend"
import {
  PostgresVaultPaymentCredentialBackend,
  type SensitiveParameterizedSqlExecutor,
} from "./postgres-vault-credential-backend"
import { PrismaPaymentProviderAccountRepository } from "./provider-account-repository"
import {
  PaymentProviderAccountService,
  type ProviderCredentialVaultPort,
} from "./provider-account-service"
import { PaymentProviderRegistry } from "./provider-registry"

class UnavailableProviderCredentialVault implements ProviderCredentialVaultPort {
  private unavailable(): never {
    throw new PaymentCredentialVaultError("PAYMENT_CREDENTIAL_BACKEND_UNAVAILABLE")
  }

  async store(): Promise<never> {
    return this.unavailable()
  }

  async read(): Promise<never> {
    return this.unavailable()
  }

  async rotate(): Promise<never> {
    return this.unavailable()
  }

  async revoke(): Promise<never> {
    return this.unavailable()
  }
}

function secureVaultEnabled() {
  return (
    process.env.PAYMENT_PROVIDER_CREDENTIAL_VAULT_ENABLED === "true" &&
    process.env.PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED === "true"
  )
}

function createSensitiveExecutor(prisma: PrismaClient): SensitiveParameterizedSqlExecutor {
  return {
    sensitiveValuesAreNeverLogged: true,
    async executeSensitive<Row>(statement: string, parameters: readonly unknown[]) {
      // Statements are constants owned by PostgresVaultPaymentCredentialBackend. Values remain
      // bound parameters; this executor must only be enabled after the database/proxy logging
      // review represented by PAYMENT_PROVIDER_SENSITIVE_SQL_LOGGING_REVIEWED=true.
      const rows = await prisma.$queryRawUnsafe<Row[]>(statement, ...parameters)
      return { rows }
    },
  }
}

function createCredentialVault(): ProviderCredentialVaultPort {
  if (!secureVaultEnabled()) return new UnavailableProviderCredentialVault()
  try {
    const keyring = parsePaymentCredentialEncryptionKeyring(
      process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING
    )
    const postgresVault = new PostgresVaultPaymentCredentialBackend(
      createSensitiveExecutor(db)
    )
    return new PaymentProviderCredentialVault(
      new AesGcmEncryptedPaymentCredentialBackend(postgresVault, keyring)
    )
  } catch {
    return new UnavailableProviderCredentialVault()
  }
}

let runtimeService: PaymentProviderAccountService | null = null
let runtimeVault: ProviderCredentialVaultPort | null = null
let runtimeRegistry: PaymentProviderRegistry | null = null

export function getPaymentProviderCredentialVault() {
  if (!runtimeVault) runtimeVault = createCredentialVault()
  return runtimeVault
}

export function getPaymentProviderRegistry() {
  if (!runtimeRegistry) {
    runtimeRegistry = new PaymentProviderRegistry()
      .register(new StripePaymentProviderAdapter())
      .register(new RyftPaymentProviderAdapter())
      .register(new RevolutPaymentProviderAdapter())
      .register(new MolliePaymentProviderAdapter())
      .register(new SquarePaymentProviderAdapter())
      .register(new BraintreePaymentProviderAdapter())
      .register(new CheckoutComPaymentProviderAdapter())
      .register(new AdyenPaymentProviderAdapter())
      .register(new WorldpayPaymentProviderAdapter())
      .register(new SumUpPaymentProviderAdapter())
  }
  return runtimeRegistry
}

export function getPaymentProviderAccountService() {
  if (!runtimeService) {
    runtimeService = new PaymentProviderAccountService(
      new PrismaPaymentProviderAccountRepository(db),
      getPaymentProviderCredentialVault(),
      getPaymentProviderRegistry()
    )
  }
  return runtimeService
}

/**
 * Installs an entirely in-process provider runtime for isolated integration
 * tests. The explicit environment gate prevents application code from
 * replacing the production credential vault or adapter registry by accident.
 */
export function configurePaymentProviderRuntimeForTests(input: {
  vault: ProviderCredentialVaultPort
  registry: PaymentProviderRegistry
}) {
  if (process.env.PAYMENT_PROVIDER_TEST_RUNTIME !== "true") {
    throw new Error("Payment provider test runtime is not enabled")
  }
  runtimeService = null
  runtimeVault = input.vault
  runtimeRegistry = input.registry
}

export function resetPaymentProviderAccountRuntimeForTests() {
  runtimeService = null
  runtimeVault = null
  runtimeRegistry = null
}
