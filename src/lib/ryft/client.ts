import { PAYMENT_PLATFORM_ACCOUNT_SCOPE, normalizePaymentAccountScope } from "../payments/provider"
import {
  getRyftServerConfig,
  type RyftEnvironment,
  type RyftServerConfig,
} from "./config"
import { assertRyftMetadata } from "./metadata"
import type {
  RyftAccount,
  RyftAccountAuthorization,
  RyftAccountLink,
  RyftApiErrorElement,
  RyftApiErrorResponse,
  RyftAuthorizeAccountRequest,
  RyftBalanceQuery,
  RyftBalances,
  RyftCapturePaymentRequest,
  RyftCreateAccountLinkRequest,
  RyftCreateAccountRequest,
  RyftCreateCustomerRequest,
  RyftCreatePaymentSessionRequest,
  RyftCreatePayoutRequest,
  RyftCreateRefundRequest,
  RyftCustomer,
  RyftCustomerListQuery,
  RyftCustomersPage,
  RyftDeletedResource,
  RyftEvent,
  RyftEventsPage,
  RyftListQuery,
  RyftPaymentMethod,
  RyftPaymentMethodsPage,
  RyftPaymentSession,
  RyftPaymentSessionsPage,
  RyftPaymentTransaction,
  RyftPaymentTransactionsPage,
  RyftPayout,
  RyftPayoutListQuery,
  RyftPayoutMethods,
  RyftPayoutsPage,
  RyftRequestOptions,
  RyftUpdateAccountRequest,
  RyftUpdateCustomerRequest,
  RyftUpdatePaymentSessionRequest,
} from "./types"

type FetchImplementation = typeof fetch
type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE"
type QueryValue = string | number | boolean | null | undefined

interface RequestArguments {
  method: HttpMethod
  path: string
  query?: object
  body?: unknown
  options?: RyftRequestOptions
}

export interface RyftClientOptions {
  secretKey: string
  environment?: RyftEnvironment
  baseUrl?: string
  timeoutMs?: number
  maxReadRetries?: number
  allowProductionWrites?: boolean
  fetch?: FetchImplementation
  sleep?: (milliseconds: number) => Promise<void>
  random?: () => number
}

export class RyftApiError extends Error {
  readonly name = "RyftApiError"
  readonly status: number
  readonly code: string | null
  readonly requestId: string | null
  readonly errors: readonly RyftApiErrorElement[]
  readonly method: HttpMethod
  readonly path: string
  readonly retryable: boolean
  readonly retryAfterMs: number | null

  constructor(input: {
    status: number
    response: RyftApiErrorResponse | null
    method: HttpMethod
    path: string
    retryAfterMs?: number | null
  }) {
    const errors = Array.isArray(input.response?.errors) ? input.response!.errors! : []
    const message =
      errors.find((error) => typeof error.message === "string")?.message ||
      `Ryft API request failed with HTTP ${input.status}`
    super(message)
    this.status = input.status
    this.code = typeof input.response?.code === "string" ? input.response.code : null
    this.requestId =
      typeof input.response?.requestId === "string" ? input.response.requestId : null
    this.errors = errors
    this.method = input.method
    this.path = input.path
    this.retryable = input.status === 429 || input.status >= 500
    this.retryAfterMs = input.retryAfterMs ?? null
  }
}

export class RyftTransportError extends Error {
  readonly name = "RyftTransportError"
  readonly code = "RYFT_TRANSPORT_ERROR"
  readonly method: HttpMethod
  readonly path: string
  readonly timedOut: boolean
  readonly retryable = true

  constructor(input: {
    method: HttpMethod
    path: string
    timedOut: boolean
    cause: unknown
  }) {
    super(input.timedOut ? "Ryft API request timed out" : "Ryft API request could not be completed", {
      cause: input.cause,
    })
    this.method = input.method
    this.path = input.path
    this.timedOut = input.timedOut
  }
}

export class RyftProductionWriteDisabledError extends Error {
  readonly name = "RyftProductionWriteDisabledError"
  readonly code = "RYFT_PRODUCTION_WRITES_DISABLED"

  constructor() {
    super(
      "Ryft production writes are disabled; set RYFT_PRODUCTION_WRITES_ENABLED=true after cutover approval"
    )
  }
}

export function isRyftApiError(error: unknown): error is RyftApiError {
  return error instanceof RyftApiError
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function normalizeBaseUrl(value: string): string {
  const url = new URL(value)
  if (url.search || url.hash || url.username || url.password) {
    throw new Error("Ryft API base URL must not contain credentials, query or fragment")
  }
  return url.toString().replace(/\/$/, "")
}

function encodePathSegment(value: string, fieldName: string): string {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${fieldName} cannot be empty`)
  return encodeURIComponent(normalized)
}

function buildPath(path: string, query?: object): string {
  if (!query) return path
  const search = new URLSearchParams()
  for (const [key, rawValue] of Object.entries(query)) {
    const value = rawValue as QueryValue
    if (
      value !== undefined &&
      value !== null &&
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean"
    ) {
      throw new Error(`Ryft query parameter ${key} must be a scalar value`)
    }
    if (value !== undefined && value !== null) search.set(key, String(value))
  }
  const encoded = search.toString()
  return encoded ? `${path}?${encoded}` : path
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)

  const date = Date.parse(value)
  if (Number.isNaN(date)) return null
  return Math.max(0, date - Date.now())
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function asApiErrorResponse(value: unknown): RyftApiErrorResponse | null {
  return value !== null && typeof value === "object"
    ? (value as RyftApiErrorResponse)
    : null
}

export class RyftClient {
  private readonly secretKey: string
  private readonly environment: RyftEnvironment
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly maxReadRetries: number
  private readonly allowProductionWrites: boolean
  private readonly fetchImplementation: FetchImplementation
  private readonly sleep: (milliseconds: number) => Promise<void>
  private readonly random: () => number

  constructor(options: RyftClientOptions) {
    this.secretKey = options.secretKey.trim()
    if (!this.secretKey) throw new Error("Ryft secret key cannot be empty")
    this.environment = options.environment || "sandbox"
    this.baseUrl = normalizeBaseUrl(
      options.baseUrl ||
        (this.environment === "production"
          ? "https://api.ryftpay.com/v1"
          : "https://sandbox-api.ryftpay.com/v1")
    )
    this.timeoutMs = options.timeoutMs ?? 10_000
    this.maxReadRetries = options.maxReadRetries ?? 3
    this.allowProductionWrites = options.allowProductionWrites ?? false
    this.fetchImplementation = options.fetch || fetch
    this.sleep = options.sleep || defaultSleep
    this.random = options.random || Math.random

    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1) {
      throw new Error("Ryft timeoutMs must be a positive integer")
    }
    if (
      !Number.isSafeInteger(this.maxReadRetries) ||
      this.maxReadRetries < 0 ||
      this.maxReadRetries > 8
    ) {
      throw new Error("Ryft maxReadRetries must be an integer from 0 to 8")
    }
  }

  private retryDelay(attempt: number, retryAfterMs?: number | null): number {
    if (retryAfterMs !== null && retryAfterMs !== undefined) {
      return Math.min(retryAfterMs, 30_000)
    }
    const base = Math.min(250 * 2 ** attempt, 5_000)
    return Math.round(base * (0.75 + this.random() * 0.5))
  }

  private async request<T>(args: RequestArguments): Promise<T> {
    if (
      this.environment === "production" &&
      args.method !== "GET" &&
      !this.allowProductionWrites
    ) {
      throw new RyftProductionWriteDisabledError()
    }

    const requestPath = buildPath(args.path, args.query)
    const maxAttempts = args.method === "GET" ? this.maxReadRetries + 1 : 1
    let attempt = 0

    while (attempt < maxAttempts) {
      const controller = new AbortController()
      let timedOut = false
      const timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, this.timeoutMs)
      const abortFromCaller = () => controller.abort(args.options?.signal?.reason)
      args.options?.signal?.addEventListener("abort", abortFromCaller, { once: true })

      try {
        if (args.options?.signal?.aborted) controller.abort(args.options.signal.reason)

        const headers = new Headers({
          Accept: "application/json",
          Authorization: this.secretKey,
        })
        if (args.body !== undefined) headers.set("Content-Type", "application/json")

        const requestedAccountId = args.options?.accountId
        if (requestedAccountId && requestedAccountId !== PAYMENT_PLATFORM_ACCOUNT_SCOPE) {
          headers.set("Account", normalizePaymentAccountScope(requestedAccountId, "Ryft accountId"))
        }

        const response = await this.fetchImplementation(`${this.baseUrl}${requestPath}`, {
          method: args.method,
          headers,
          body: args.body === undefined ? undefined : JSON.stringify(args.body),
          signal: controller.signal,
        })
        const parsedBody = await parseResponseBody(response)

        if (response.ok) return parsedBody as T

        const error = new RyftApiError({
          status: response.status,
          response: asApiErrorResponse(parsedBody),
          method: args.method,
          path: args.path,
          retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
        })
        attempt += 1
        if (args.method !== "GET" || !error.retryable || attempt >= maxAttempts) {
          throw error
        }
        await this.sleep(this.retryDelay(attempt - 1, error.retryAfterMs))
      } catch (error) {
        if (error instanceof RyftApiError) throw error
        if (args.options?.signal?.aborted && !timedOut) throw error

        const transportError = new RyftTransportError({
          method: args.method,
          path: args.path,
          timedOut,
          cause: error,
        })
        attempt += 1
        if (args.method !== "GET" || attempt >= maxAttempts) throw transportError
        await this.sleep(this.retryDelay(attempt - 1))
      } finally {
        clearTimeout(timeout)
        args.options?.signal?.removeEventListener("abort", abortFromCaller)
      }
    }

    throw new RyftTransportError({
      method: args.method,
      path: args.path,
      timedOut: false,
      cause: new Error("Ryft retry loop exhausted"),
    })
  }

  readonly paymentSessions = {
    create: async (body: RyftCreatePaymentSessionRequest, options?: RyftRequestOptions) => {
      assertRyftMetadata(body.metadata, { maxEntries: 10 })
      return this.request<RyftPaymentSession>({
        method: "POST",
        path: "/payment-sessions",
        body,
        options,
      })
    },
    list: (query: RyftListQuery = {}, options?: RyftRequestOptions) =>
      this.request<RyftPaymentSessionsPage>({
        method: "GET",
        path: "/payment-sessions",
        query,
        options,
      }),
    get: (paymentSessionId: string, options?: RyftRequestOptions) =>
      this.request<RyftPaymentSession>({
        method: "GET",
        path: `/payment-sessions/${encodePathSegment(paymentSessionId, "paymentSessionId")}`,
        options,
      }),
    update: (
      paymentSessionId: string,
      body: RyftUpdatePaymentSessionRequest,
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentSession>({
        method: "PATCH",
        path: `/payment-sessions/${encodePathSegment(paymentSessionId, "paymentSessionId")}`,
        body,
        options,
      }),
    listTransactions: (
      paymentSessionId: string,
      query: RyftListQuery = {},
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentTransactionsPage>({
        method: "GET",
        path: `/payment-sessions/${encodePathSegment(
          paymentSessionId,
          "paymentSessionId"
        )}/transactions`,
        query,
        options,
      }),
    getTransaction: (
      paymentSessionId: string,
      transactionId: string,
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentTransaction>({
        method: "GET",
        path: `/payment-sessions/${encodePathSegment(
          paymentSessionId,
          "paymentSessionId"
        )}/transactions/${encodePathSegment(transactionId, "transactionId")}`,
        options,
      }),
    capture: (
      paymentSessionId: string,
      body: RyftCapturePaymentRequest = {},
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentTransaction>({
        method: "POST",
        path: `/payment-sessions/${encodePathSegment(
          paymentSessionId,
          "paymentSessionId"
        )}/captures`,
        body,
        options,
      }),
    void: (paymentSessionId: string, options?: RyftRequestOptions) =>
      this.request<RyftPaymentTransaction>({
        method: "POST",
        path: `/payment-sessions/${encodePathSegment(
          paymentSessionId,
          "paymentSessionId"
        )}/voids`,
        options,
      }),
    refund: (
      paymentSessionId: string,
      body: RyftCreateRefundRequest = {},
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentTransaction>({
        method: "POST",
        path: `/payment-sessions/${encodePathSegment(
          paymentSessionId,
          "paymentSessionId"
        )}/refunds`,
        body,
        options,
      }),
  }

  readonly customers = {
    create: async (body: RyftCreateCustomerRequest, options?: RyftRequestOptions) => {
      assertRyftMetadata(body.metadata, { maxEntries: 5 })
      return this.request<RyftCustomer>({
        method: "POST",
        path: "/customers",
        body,
        options,
      })
    },
    list: (query: RyftCustomerListQuery = {}, options?: RyftRequestOptions) =>
      this.request<RyftCustomersPage>({
        method: "GET",
        path: "/customers",
        query,
        options,
      }),
    get: (customerId: string, options?: RyftRequestOptions) =>
      this.request<RyftCustomer>({
        method: "GET",
        path: `/customers/${encodePathSegment(customerId, "customerId")}`,
        options,
      }),
    update: async (
      customerId: string,
      body: RyftUpdateCustomerRequest,
      options?: RyftRequestOptions
    ) => {
      assertRyftMetadata(body.metadata, { maxEntries: 5 })
      return this.request<RyftCustomer>({
        method: "PATCH",
        path: `/customers/${encodePathSegment(customerId, "customerId")}`,
        body,
        options,
      })
    },
    delete: (customerId: string, options?: RyftRequestOptions) =>
      this.request<RyftDeletedResource>({
        method: "DELETE",
        path: `/customers/${encodePathSegment(customerId, "customerId")}`,
        options,
      }),
    listPaymentMethods: (customerId: string, options?: RyftRequestOptions) =>
      this.request<RyftPaymentMethodsPage>({
        method: "GET",
        path: `/customers/${encodePathSegment(customerId, "customerId")}/payment-methods`,
        options,
      }),
  }

  readonly paymentMethods = {
    get: (paymentMethodId: string, options?: RyftRequestOptions) =>
      this.request<RyftPaymentMethod>({
        method: "GET",
        path: `/payment-methods/${encodePathSegment(paymentMethodId, "paymentMethodId")}`,
        options,
      }),
    update: (
      paymentMethodId: string,
      body: Record<string, unknown>,
      options?: RyftRequestOptions
    ) =>
      this.request<RyftPaymentMethod>({
        method: "PATCH",
        path: `/payment-methods/${encodePathSegment(paymentMethodId, "paymentMethodId")}`,
        body,
        options,
      }),
    delete: (paymentMethodId: string, options?: RyftRequestOptions) =>
      this.request<RyftDeletedResource>({
        method: "DELETE",
        path: `/payment-methods/${encodePathSegment(paymentMethodId, "paymentMethodId")}`,
        options,
      }),
  }

  readonly events = {
    list: (query: Pick<RyftListQuery, "ascending" | "limit"> = {}, options?: RyftRequestOptions) =>
      this.request<RyftEventsPage>({ method: "GET", path: "/events", query, options }),
    get: <T = Record<string, unknown>>(eventId: string, options?: RyftRequestOptions) =>
      this.request<RyftEvent<T>>({
        method: "GET",
        path: `/events/${encodePathSegment(eventId, "eventId")}`,
        options,
      }),
  }

  readonly accounts = {
    create: async (body: RyftCreateAccountRequest) => {
      assertRyftMetadata(body.metadata, { maxEntries: 5 })
      return this.request<RyftAccount>({ method: "POST", path: "/accounts", body })
    },
    get: (accountId: string) =>
      this.request<RyftAccount>({
        method: "GET",
        path: `/accounts/${encodePathSegment(accountId, "accountId")}`,
      }),
    update: async (accountId: string, body: RyftUpdateAccountRequest) => {
      assertRyftMetadata(body.metadata, { maxEntries: 5 })
      return this.request<RyftAccount>({
        method: "PATCH",
        path: `/accounts/${encodePathSegment(accountId, "accountId")}`,
        body,
      })
    },
    authorize: (body: RyftAuthorizeAccountRequest) =>
      this.request<RyftAccountAuthorization>({
        method: "POST",
        path: "/accounts/authorize",
        body,
      }),
  }

  readonly accountLinks = {
    create: (body: RyftCreateAccountLinkRequest) =>
      this.request<RyftAccountLink>({ method: "POST", path: "/account-links", body }),
  }

  readonly balances = {
    list: (query: RyftBalanceQuery = {}, options?: RyftRequestOptions) =>
      this.request<RyftBalances>({ method: "GET", path: "/balances", query, options }),
  }

  readonly payouts = {
    create: async (accountId: string, body: RyftCreatePayoutRequest) => {
      assertRyftMetadata(body.metadata, { maxEntries: 5 })
      return this.request<RyftPayout>({
        method: "POST",
        path: `/accounts/${encodePathSegment(accountId, "accountId")}/payouts`,
        body,
      })
    },
    list: (accountId: string, query: RyftPayoutListQuery = {}) =>
      this.request<RyftPayoutsPage>({
        method: "GET",
        path: `/accounts/${encodePathSegment(accountId, "accountId")}/payouts`,
        query,
      }),
    get: (accountId: string, payoutId: string) =>
      this.request<RyftPayout>({
        method: "GET",
        path: `/accounts/${encodePathSegment(
          accountId,
          "accountId"
        )}/payouts/${encodePathSegment(payoutId, "payoutId")}`,
      }),
  }

  readonly accountPayoutMethods = {
    list: (accountId: string) =>
      this.request<RyftPayoutMethods>({
        method: "GET",
        path: `/accounts/${encodePathSegment(accountId, "accountId")}/payout-methods`,
      }),
  }
}

export function createRyftClient(
  overrides: Partial<Omit<RyftClientOptions, "secretKey">> & { secretKey?: string } = {},
  config?: RyftServerConfig
): RyftClient {
  const resolvedConfig = config || getRyftServerConfig()
  return new RyftClient({
    secretKey: overrides.secretKey || resolvedConfig.secretKey,
    environment: overrides.environment || resolvedConfig.environment,
    baseUrl: overrides.baseUrl || resolvedConfig.apiBaseUrl,
    timeoutMs: overrides.timeoutMs ?? resolvedConfig.requestTimeoutMs,
    maxReadRetries: overrides.maxReadRetries ?? resolvedConfig.maxReadRetries,
    allowProductionWrites:
      overrides.allowProductionWrites ?? resolvedConfig.allowProductionWrites,
    fetch: overrides.fetch,
    sleep: overrides.sleep,
    random: overrides.random,
  })
}
