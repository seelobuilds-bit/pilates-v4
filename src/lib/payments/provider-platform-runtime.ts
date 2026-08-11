import { db } from "@/lib/db"
import {
  claimProviderPaymentCustomerAction,
  claimProviderPaymentOperation,
  findProviderPaymentOperationReplay,
  loadProviderCheckoutOperation,
  recordProviderPaymentOperationOutcome,
  reserveProviderPaymentOperation,
} from "./payment-operation-service"
import { resolvePaymentRouteFromDatabase } from "./payment-routing-service"
import {
  getPaymentProviderCredentialVault,
  getPaymentProviderRegistry,
} from "./provider-account-runtime"
import { ProviderCheckoutRefreshService } from "./provider-checkout-refresh-service"
import { ProviderCheckoutService } from "./provider-checkout-service"
import { resolveCustomerInitiatedPaymentMethodForCheckout } from "./provider-customer-saved-method-database"
import { PrismaPaymentProviderExecutionResolver } from "./provider-execution-resolver"
import { providerHostedOrigins } from "./provider-hosted-origins"
import { settleTerminalProviderCheckoutDurably } from "./provider-settlement-retry"
import type { PaymentProviderEnvironment } from "./provider-types"

export function paymentProviderRuntimeEnvironment(): PaymentProviderEnvironment {
  const configured = process.env.PAYMENT_PROVIDER_DEFAULT_ENVIRONMENT?.trim().toUpperCase()
  if (configured === "SANDBOX" || configured === "LIVE") return configured
  return process.env.NODE_ENV === "production" ? "LIVE" : "SANDBOX"
}

function requiredRuntimeSecret(name: string, minimumBytes: number) {
  const value = process.env[name]?.trim()
  if (!value || Buffer.byteLength(value, "utf8") < minimumBytes) {
    throw new Error(`${name} is not configured securely`)
  }
  return value
}

function checkoutBaseUrl() {
  const raw = requiredRuntimeSecret("PAYMENT_CHECKOUT_BASE_URL", 12)
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error("PAYMENT_CHECKOUT_BASE_URL is invalid")
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("PAYMENT_CHECKOUT_BASE_URL must be HTTPS")
  }
  return parsed.origin
}

let executionResolver: PrismaPaymentProviderExecutionResolver | null = null
let checkoutService: ProviderCheckoutService | null = null
let refreshService: ProviderCheckoutRefreshService | null = null

export function getPaymentProviderExecutionResolver() {
  if (!executionResolver) {
    executionResolver = new PrismaPaymentProviderExecutionResolver(
      db,
      getPaymentProviderCredentialVault(),
      getPaymentProviderRegistry()
    )
  }
  return executionResolver
}

function checkoutDependencies() {
  const resolver = getPaymentProviderExecutionResolver()
  return {
    findReplay: findProviderPaymentOperationReplay,
    resolveRoute: resolvePaymentRouteFromDatabase,
    resolveExecution: (input: Parameters<typeof resolver.resolve>[0]) =>
      resolver.resolve(input),
    reserve: reserveProviderPaymentOperation,
    claim: claimProviderPaymentOperation,
    claimCustomerAction: claimProviderPaymentCustomerAction,
    record: recordProviderPaymentOperationOutcome,
    load: loadProviderCheckoutOperation,
    settleTerminal: (operation: Parameters<
      typeof settleTerminalProviderCheckoutDurably
    >[0]["operation"]) =>
      settleTerminalProviderCheckoutDurably({ operation }),
    resolveCustomerInitiatedPaymentMethod:
      resolveCustomerInitiatedPaymentMethodForCheckout,
    checkoutBaseUrl: checkoutBaseUrl(),
    checkoutAccessSecret: requiredRuntimeSecret(
      "PAYMENT_CHECKOUT_ACCESS_SECRET",
      32
    ),
    allowedHostedOrigins: (
      provider: Parameters<typeof providerHostedOrigins>[0]["provider"],
      environment: Parameters<typeof providerHostedOrigins>[0]["environment"]
    ) => providerHostedOrigins({ provider, environment }),
  }
}

export function getProviderCheckoutService() {
  if (!checkoutService) checkoutService = new ProviderCheckoutService(checkoutDependencies())
  return checkoutService
}

export function getProviderCheckoutRefreshService() {
  if (!refreshService) refreshService = new ProviderCheckoutRefreshService(checkoutDependencies())
  return refreshService
}

export function getProviderCheckoutPublicConfiguration() {
  return {
    checkoutBaseUrl: checkoutBaseUrl(),
    checkoutAccessSecret: requiredRuntimeSecret(
      "PAYMENT_CHECKOUT_ACCESS_SECRET",
      32
    ),
  }
}

export function resetPaymentProviderPlatformRuntimeForTests() {
  executionResolver = null
  checkoutService = null
  refreshService = null
}
