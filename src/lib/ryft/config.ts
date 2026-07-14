import { PaymentProviderConfigurationError } from "../payments/provider"

export type RyftEnvironment = "sandbox" | "production"
type RyftEnvironmentVariables = Record<string, string | undefined>

export const RYFT_SANDBOX_API_BASE_URL = "https://sandbox-api.ryftpay.com/v1"
export const RYFT_PRODUCTION_API_BASE_URL = "https://api.ryftpay.com/v1"

export interface RyftServerConfig {
  enabled: boolean
  environment: RyftEnvironment
  apiBaseUrl: string
  secretKey: string
  requestTimeoutMs: number
  maxReadRetries: number
  allowProductionWrites: boolean
}

export interface RyftPublicConfig {
  enabled: boolean
  environment: RyftEnvironment
  publicKey: string | null
}

export class RyftConfigurationError extends PaymentProviderConfigurationError {
  readonly ryftCode = "RYFT_CONFIGURATION_ERROR"

  constructor(message: string) {
    super(message)
    this.name = "RyftConfigurationError"
  }
}

function parseBoolean(value: string | undefined, name: string, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback
  if (value === "true" || value === "1") return true
  if (value === "false" || value === "0") return false
  throw new RyftConfigurationError(`${name} must be true or false`)
}

function parseInteger(
  value: string | undefined,
  name: string,
  fallback: number,
  range: { min: number; max: number }
): number {
  if (value === undefined || value.trim() === "") return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < range.min || parsed > range.max) {
    throw new RyftConfigurationError(
      `${name} must be an integer from ${range.min} to ${range.max}`
    )
  }
  return parsed
}

export function parseRyftEnvironment(value: string | undefined): RyftEnvironment {
  const normalized = (value || "sandbox").trim().toLowerCase()
  if (normalized === "sandbox" || normalized === "production") return normalized
  throw new RyftConfigurationError(
    "RYFT_ENVIRONMENT must be either sandbox or production"
  )
}

export function isRyftEnabled(env: RyftEnvironmentVariables = process.env): boolean {
  return parseBoolean(env.RYFT_ENABLED, "RYFT_ENABLED", false)
}

function normalizeApiBaseUrl(value: string, environment: RyftEnvironment): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new RyftConfigurationError("RYFT_API_BASE_URL must be a valid URL")
  }

  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new RyftConfigurationError("RYFT_API_BASE_URL must use HTTPS")
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new RyftConfigurationError(
      "RYFT_API_BASE_URL cannot contain credentials, a query string or a fragment"
    )
  }

  const normalized = url.toString().replace(/\/$/, "")
  if (
    environment === "production" &&
    normalized !== RYFT_PRODUCTION_API_BASE_URL &&
    process.env.NODE_ENV === "production"
  ) {
    throw new RyftConfigurationError(
      "Production Ryft must use the official production API base URL"
    )
  }
  return normalized
}

export function getRyftServerConfig(
  env: RyftEnvironmentVariables = process.env
): RyftServerConfig {
  const enabled = isRyftEnabled(env)
  const environment = parseRyftEnvironment(env.RYFT_ENVIRONMENT)
  const defaultBaseUrl =
    environment === "production"
      ? RYFT_PRODUCTION_API_BASE_URL
      : RYFT_SANDBOX_API_BASE_URL
  const secretKey = (env.RYFT_SECRET_KEY || "").trim()

  if (!secretKey) {
    throw new RyftConfigurationError("RYFT_SECRET_KEY is required on the server")
  }

  return {
    enabled,
    environment,
    apiBaseUrl: normalizeApiBaseUrl(env.RYFT_API_BASE_URL || defaultBaseUrl, environment),
    secretKey,
    requestTimeoutMs: parseInteger(
      env.RYFT_REQUEST_TIMEOUT_MS,
      "RYFT_REQUEST_TIMEOUT_MS",
      10_000,
      { min: 500, max: 60_000 }
    ),
    maxReadRetries: parseInteger(
      env.RYFT_MAX_READ_RETRIES,
      "RYFT_MAX_READ_RETRIES",
      3,
      { min: 0, max: 8 }
    ),
    allowProductionWrites:
      environment !== "production" ||
      parseBoolean(
        env.RYFT_PRODUCTION_WRITES_ENABLED,
        "RYFT_PRODUCTION_WRITES_ENABLED",
        false
      ),
  }
}

export function getRyftPublicConfig(
  env: RyftEnvironmentVariables = process.env
): RyftPublicConfig {
  return {
    enabled: isRyftEnabled(env),
    environment: parseRyftEnvironment(env.NEXT_PUBLIC_RYFT_ENVIRONMENT || env.RYFT_ENVIRONMENT),
    publicKey: (env.NEXT_PUBLIC_RYFT_PUBLIC_KEY || "").trim() || null,
  }
}

export function getRyftWebhookSecrets(options: {
  required?: boolean
  env?: RyftEnvironmentVariables
} = {}): readonly string[] {
  const env = options.env || process.env
  const secrets = [env.RYFT_WEBHOOK_SECRET, env.RYFT_WEBHOOK_SECRET_PREVIOUS]
    .map((secret) => (secret || "").trim())
    .filter((secret, index, values) => Boolean(secret) && values.indexOf(secret) === index)

  if (options.required !== false && secrets.length === 0) {
    throw new RyftConfigurationError("RYFT_WEBHOOK_SECRET is required")
  }
  return secrets
}
