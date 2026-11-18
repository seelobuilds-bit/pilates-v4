import { createSign } from "node:crypto"
import http2 from "node:http2"

// Notifications to the iPhone apps, sent straight to Apple (APNs). The Android apps go through
// Expo (see mobile-push.ts). An iPhone registers with a token string that says everything Apple
// needs: "apns:<sandbox|production>:<bundle id>:<device token in hex>". It is stored in the same
// column as an Expo token, so nothing about the table changed.
//
// Needs three settings, from one Apple push key (Apple Developer > Keys):
//   APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY (the .p8 file's text).
// Without them iPhone notifications are skipped and everything else works as before.

const APNS_HOSTS = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
} as const

export type ApnsEnvironment = keyof typeof APNS_HOSTS

export type ApnsPushToken = {
  /** The whole registered string, as stored. */
  raw: string
  environment: ApnsEnvironment
  /** The app's bundle id, e.g. com.reformedpilates.app. */
  topic: string
  deviceToken: string
}

const APNS_TOKEN_PATTERN = /^apns:(sandbox|production):([A-Za-z0-9][A-Za-z0-9.-]{2,154}):([0-9a-f]{64,200})$/

/** Reads an iPhone's registered token string. Anything else (an Expo token, rubbish) is null. */
export function parseApnsPushToken(value: string | null | undefined): ApnsPushToken | null {
  const raw = String(value || "").trim()
  const match = APNS_TOKEN_PATTERN.exec(raw)
  if (!match) return null
  return { raw, environment: match[1] as ApnsEnvironment, topic: match[2], deviceToken: match[3] }
}

export function isApnsPushToken(value: string | null | undefined) {
  return parseApnsPushToken(value) !== null
}

export type ApnsCredentials = { keyId: string; teamId: string; privateKey: string }

/** The Apple push key from the environment, or null when it isn't set up. */
export function loadApnsCredentials(env: Record<string, string | undefined> = process.env): ApnsCredentials | null {
  const keyId = String(env.APNS_KEY_ID || "").trim()
  const teamId = String(env.APNS_TEAM_ID || "").trim()
  // Pasted into a settings page the key's line breaks often arrive as the two characters "\n".
  const privateKey = String(env.APNS_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim()
  if (!keyId || !teamId || !privateKey.includes("PRIVATE KEY")) return null
  return { keyId, teamId, privateKey }
}

export function isApnsConfigured() {
  return loadApnsCredentials() !== null
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url")

/** The signed pass Apple asks for with every request (ES256, good for up to an hour). */
export function createApnsProviderToken(credentials: ApnsCredentials, now = new Date()) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: credentials.keyId }))
  const claims = base64url(JSON.stringify({ iss: credentials.teamId, iat: Math.floor(now.getTime() / 1000) }))
  const signer = createSign("SHA256")
  signer.update(`${header}.${claims}`)
  const signature = signer.sign({ key: credentials.privateKey, dsaEncoding: "ieee-p1363" })
  return `${header}.${claims}.${base64url(signature)}`
}

// Apple refuses passes older than an hour and throttles ones remade too often: keep one for 40 minutes.
const PROVIDER_TOKEN_LIFETIME_MS = 40 * 60 * 1000
let cachedProviderToken: { token: string; keyId: string; madeAt: number } | null = null

/** Apple said the pass is no good: make a fresh one next time instead of failing for 40 minutes. */
function forgetProviderToken() {
  cachedProviderToken = null
}

function providerToken(credentials: ApnsCredentials, now = new Date()) {
  if (cachedProviderToken && cachedProviderToken.keyId === credentials.keyId && now.getTime() - cachedProviderToken.madeAt < PROVIDER_TOKEN_LIFETIME_MS) {
    return cachedProviderToken.token
  }
  const token = createApnsProviderToken(credentials, now)
  cachedProviderToken = { token, keyId: credentials.keyId, madeAt: now.getTime() }
  return token
}

export type ApnsMessage = { title: string; body: string; data?: Record<string, unknown> }

/** What Apple is sent: the alert, a sound, and our own keys ("type", ids) beside it. */
export function buildApnsPayload(message: ApnsMessage) {
  const custom: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(message.data || {})) {
    if (key !== "aps") custom[key] = value
  }
  return { ...custom, aps: { alert: { title: message.title, body: message.body }, sound: "default" } }
}

export type ApnsDelivery = { status: number; reason: string | null }

/** Sends one notification to one phone and reports Apple's answer. Replaced by a pretend one in tests. */
export type ApnsTransport = (request: {
  environment: ApnsEnvironment
  deviceToken: string
  headers: Record<string, string>
  body: string
}) => Promise<ApnsDelivery>

/** Apple's "this phone no longer has the app" answers: the device is switched off on our side. */
export function isApnsTokenGone(delivery: ApnsDelivery) {
  if (delivery.status === 410) return true
  return delivery.status === 400 && (delivery.reason === "BadDeviceToken" || delivery.reason === "DeviceTokenNotForTopic")
}

const REQUEST_TIMEOUT_MS = 8_000

/** One connection per Apple host for the whole send; closed by the caller when the send is done. */
function createHttp2Transport(): { transport: ApnsTransport; close: () => void } {
  const sessions = new Map<ApnsEnvironment, http2.ClientHttp2Session>()
  const sessionFor = (environment: ApnsEnvironment) => {
    const open = sessions.get(environment)
    if (open && !open.closed && !open.destroyed) return open
    const session = http2.connect(APNS_HOSTS[environment])
    // A broken connection fails the requests on it (handled below); it must never crash the caller.
    session.on("error", () => undefined)
    sessions.set(environment, session)
    return session
  }
  const transport: ApnsTransport = ({ environment, deviceToken, headers, body }) =>
    new Promise((resolve) => {
      let settled = false
      const finish = (delivery: ApnsDelivery) => {
        if (settled) return
        settled = true
        resolve(delivery)
      }
      try {
        const request = sessionFor(environment).request({ ":method": "POST", ":path": `/3/device/${deviceToken}`, ...headers })
        let status = 0
        let text = ""
        request.setEncoding("utf8")
        request.setTimeout(REQUEST_TIMEOUT_MS, () => {
          request.close(http2.constants.NGHTTP2_CANCEL)
          finish({ status: 0, reason: "Timeout" })
        })
        request.on("response", (responseHeaders) => {
          status = Number(responseHeaders[":status"]) || 0
        })
        request.on("data", (chunk: string) => {
          text += chunk
        })
        request.on("end", () => {
          let reason: string | null = null
          try {
            reason = text ? String((JSON.parse(text) as { reason?: unknown }).reason || "") || null : null
          } catch {
            reason = null
          }
          finish({ status, reason })
        })
        request.on("error", () => finish({ status: 0, reason: "ConnectionError" }))
        // A stream Apple resets may close without ever ending: it must still settle.
        request.on("close", () => finish({ status, reason: status ? null : "ConnectionError" }))
        request.end(body)
      } catch {
        finish({ status: 0, reason: "ConnectionError" })
      }
    })
  return {
    transport,
    close: () => {
      for (const session of sessions.values()) {
        if (!session.closed && !session.destroyed) session.close()
      }
    },
  }
}

export type ApnsSendResult = {
  /** iPhones Apple accepted the notification for. */
  sent: number
  failed: number
  /** Registered strings Apple says no longer exist: switch these devices off. */
  goneTokens: string[]
  /** True when no Apple push key is set up, so nothing was tried. */
  skipped: boolean
}

const CONCURRENT_REQUESTS = 50
/** The longest one send may take in all, so a slow Apple can never run a request out of time. */
export const APNS_DEFAULT_DEADLINE_MS = 25_000

/**
 * Sends one notification to many iPhones. Never throws: a phone that can't be reached is counted
 * as failed, and with no Apple push key nothing is tried at all.
 */
export async function sendApnsNotifications(
  tokens: ApnsPushToken[],
  message: ApnsMessage,
  options: { credentials?: ApnsCredentials | null; transport?: ApnsTransport; now?: Date; deadlineMs?: number } = {}
): Promise<ApnsSendResult> {
  const credentials = options.credentials === undefined ? loadApnsCredentials() : options.credentials
  if (tokens.length === 0) return { sent: 0, failed: 0, goneTokens: [], skipped: false }
  if (!credentials) return { sent: 0, failed: 0, goneTokens: [], skipped: true }

  const now = options.now ?? new Date()
  const body = JSON.stringify(buildApnsPayload(message))
  let authorization: string
  try {
    authorization = `bearer ${providerToken(credentials, now)}`
  } catch (error) {
    console.error("Apple push key could not be used:", error instanceof Error ? error.message : "unknown error")
    return { sent: 0, failed: tokens.length, goneTokens: [], skipped: false }
  }
  const own = options.transport ? null : createHttp2Transport()
  const transport = options.transport ?? own!.transport
  const result: ApnsSendResult = { sent: 0, failed: 0, goneTokens: [], skipped: false }
  const startedAt = Date.now()
  const deadlineMs = options.deadlineMs ?? APNS_DEFAULT_DEADLINE_MS
  let passRefused = false
  try {
    for (let start = 0; start < tokens.length; start += CONCURRENT_REQUESTS) {
      // Out of time, or Apple refused our pass: the phones not yet tried count as not reached.
      if (passRefused || Date.now() - startedAt >= deadlineMs) {
        result.failed += tokens.length - start
        break
      }
      const batch = tokens.slice(start, start + CONCURRENT_REQUESTS)
      const deliveries = await Promise.all(
        batch.map((token) =>
          transport({
            environment: token.environment,
            deviceToken: token.deviceToken,
            headers: {
              authorization,
              "apns-topic": token.topic,
              "apns-push-type": "alert",
              "apns-priority": "10",
              // Apple keeps trying for a day if the phone is off.
              "apns-expiration": String(Math.floor(now.getTime() / 1000) + 24 * 60 * 60),
            },
            body,
          }).catch((): ApnsDelivery => ({ status: 0, reason: "ConnectionError" }))
        )
      )
      deliveries.forEach((delivery, index) => {
        if (delivery.status === 200) {
          result.sent += 1
          return
        }
        result.failed += 1
        if (isApnsTokenGone(delivery)) result.goneTokens.push(batch[index].raw)
        else if (delivery.status === 403) {
          if (!passRefused) console.error("Apple refused the push key:", delivery.reason)
          passRefused = true
        }
      })
      if (passRefused) forgetProviderToken()
    }
  } finally {
    own?.close()
  }
  return result
}
