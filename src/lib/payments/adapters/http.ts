import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { getCurrencyMinorUnitMultiplier } from "../../currency-minor-units"
import type { ProviderExecutionContext } from "../provider-types"

export type ProviderHttpResponse = {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}

export type ProviderHttpClient = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    timeoutMs?: number
  }
) => Promise<ProviderHttpResponse>

export class ProviderHttpError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly requestId: string | null,
    readonly payload: Record<string, unknown> | null = null
  ) {
    super(`${provider} request failed with status ${status}${requestId ? ` (request ${requestId})` : ""}`)
    this.name = "ProviderHttpError"
  }
}

export const PROVIDER_HTTP_TIMEOUT_MS = 12_000

export function defaultProviderHttpClient(
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    timeoutMs?: number
  }
) {
  const { timeoutMs = PROVIDER_HTTP_TIMEOUT_MS, ...requestInit } = init
  return fetch(url, {
    ...requestInit,
    signal: AbortSignal.timeout(timeoutMs),
  })
}

export function assertStudioOwnedAccount(context: ProviderExecutionContext) {
  if (context.account.ownership !== "STUDIO_OWNED") {
    throw new Error("Platform-managed credentials cannot receive provider-neutral payments")
  }
  if (context.account.connectionType === "LEGACY_CONNECT") {
    throw new Error("Legacy connected-account credentials cannot receive provider-neutral payments")
  }
}

export function requireProviderCredential(
  context: ProviderExecutionContext,
  provider: string,
  ...keys: string[]
) {
  for (const key of keys) {
    const value = context.credentials[key]
    if (value?.trim()) return value.trim()
  }
  throw new Error(`${provider} credential ${keys.join(" or ")} is not configured`)
}

export function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string
) {
  const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
  return Array.isArray(value) ? value[0] : value
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function valueAt(value: unknown, path: readonly string[]) {
  let cursor: unknown = value
  for (const key of path) {
    if (Array.isArray(cursor)) {
      if (!/^\d+$/.test(key)) return null
      const index = Number(key)
      if (!Number.isSafeInteger(index) || index >= cursor.length) return null
      cursor = cursor[index]
      continue
    }
    if (!isRecord(cursor)) return null
    cursor = cursor[key]
  }
  return cursor
}

export function recordAt(value: unknown, ...path: string[]) {
  const cursor = valueAt(value, path)
  return isRecord(cursor) ? cursor : null
}

export function stringAt(value: unknown, ...path: string[]) {
  const cursor = valueAt(value, path)
  return typeof cursor === "string" ? cursor : null
}

export function numberAt(value: unknown, ...path: string[]) {
  const cursor = valueAt(value, path)
  return typeof cursor === "number" && Number.isFinite(cursor) ? cursor : null
}

export async function parseProviderJson(
  provider: string,
  response: ProviderHttpResponse,
  requestIdHeaders: readonly string[] = []
): Promise<Record<string, unknown>> {
  const body = await response.text()
  const requestId = requestIdHeaders.map((name) => response.headers.get(name)).find(Boolean) || null
  let parsed: unknown
  if (body) {
    try {
      parsed = JSON.parse(body)
    } catch {
      if (!response.ok) {
        throw new ProviderHttpError(provider, response.status, requestId)
      }
      throw new Error(`${provider} returned an invalid JSON response`)
    }
  }
  if (!response.ok) {
    throw new ProviderHttpError(
      provider,
      response.status,
      requestId,
      isRecord(parsed) ? parsed : null
    )
  }
  if (!body) return {}
  if (!isRecord(parsed)) {
    throw new Error(`${provider} returned an invalid response shape`)
  }
  return parsed
}

/**
 * These statuses are explicit rejections where the provider did not accept a
 * new payment. Ambiguous transport/server outcomes, timeouts, idempotency
 * conflicts and rate limits are intentionally excluded.
 */
export function isDefinitivePaymentHttpFailure(
  error: unknown
): error is ProviderHttpError {
  return (
    error instanceof ProviderHttpError &&
    new Set([400, 401, 402, 403, 404, 422]).has(error.status)
  )
}

export function constantTimeEqual(actual: string, expected: string) {
  const actualBytes = Buffer.from(actual)
  const expectedBytes = Buffer.from(expected)
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes)
}

export function verifyHmac(
  algorithm: "sha1" | "sha256",
  secret: string,
  payload: string,
  actual: string,
  encoding: "hex" | "base64"
) {
  const expected = createHmac(algorithm, secret).update(payload, "utf8").digest(encoding)
  return constantTimeEqual(actual, expected)
}

const THREE_DECIMAL_CURRENCIES = new Set(["bhd", "jod", "kwd", "omr", "tnd"])

export function minorToDecimalString(amountMinor: number, currency: string) {
  const normalized = currency.trim().toLowerCase()
  const multiplier = THREE_DECIMAL_CURRENCIES.has(normalized)
    ? 1000
    : getCurrencyMinorUnitMultiplier(normalized)
  const whole = Math.floor(amountMinor / multiplier)
  const remainder = amountMinor % multiplier
  if (multiplier === 1) return String(whole)
  return `${whole}.${String(remainder).padStart(Math.log10(multiplier), "0")}`
}

export function decimalStringToMinor(value: unknown, currency: string) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,3})?$/.test(value)) {
    throw new Error("Provider returned an invalid monetary amount")
  }
  const normalized = currency.trim().toLowerCase()
  const multiplier = THREE_DECIMAL_CURRENCIES.has(normalized)
    ? 1000
    : getCurrencyMinorUnitMultiplier(normalized)
  const [whole, fraction = ""] = value.split(".")
  const digits = Math.log10(multiplier)
  if (fraction.length > digits) throw new Error("Provider returned an over-precise monetary amount")
  const amount = Number(whole) * multiplier + Number(fraction.padEnd(digits, "0") || 0)
  if (!Number.isSafeInteger(amount)) throw new Error("Provider returned an unsafe monetary amount")
  return amount
}

export function safeDate(value: unknown) {
  if (typeof value !== "string") return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function truncateProviderReference(value: string, max: number) {
  return value.length <= max ? value : value.slice(0, max)
}

export function boundedIdempotencyKey(value: string, max: number) {
  const normalized = value.trim()
  if (!normalized || /\p{Cc}/u.test(normalized)) throw new Error("Provider idempotency key is invalid")
  if (normalized.length <= max) return normalized
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, max)
}

export function assertPositiveMinorAmount(value: number, field = "amountMinor") {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} must be a positive integer`)
  }
  return value
}
