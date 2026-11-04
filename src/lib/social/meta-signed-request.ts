import { createHmac, timingSafeEqual } from "node:crypto"

// Meta's "signed_request": what its Deauthorize and Data deletion callbacks post to us.
// Format: <signature>.<payload>, both base64url. The signature is HMAC-SHA256 of the payload part
// (as sent, still encoded) with the app secret. The payload is JSON with algorithm, issued_at and
// user_id. Docs: developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback

export type MetaSignedRequest = {
  algorithm: string
  issued_at?: number
  expires?: number
  user_id: string
}

export type SignedRequestResult =
  | { ok: true; payload: MetaSignedRequest }
  | { ok: false; reason: "missing" | "malformed" | "bad_signature" | "wrong_algorithm" | "no_user" | "no_secret" }

export function base64UrlToBuffer(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4))
  return Buffer.from(normalized + padding, "base64")
}

export function bufferToBase64Url(value: Buffer) {
  return value.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

/**
 * Checks a signed_request against each candidate secret (the Instagram app secret first; Meta does
 * not say which secret signs Instagram Login callbacks, so a second one may be configured).
 */
export function parseMetaSignedRequest(signedRequest: string | null | undefined, secrets: Array<string | null | undefined>): SignedRequestResult {
  const usableSecrets = secrets.map((secret) => String(secret ?? "").trim()).filter(Boolean)
  if (usableSecrets.length === 0) return { ok: false, reason: "no_secret" }
  const value = String(signedRequest ?? "").trim()
  if (!value) return { ok: false, reason: "missing" }
  const parts = value.split(".")
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" }
  const [encodedSignature, encodedPayload] = parts

  let payload: Partial<MetaSignedRequest> & { user_id?: unknown }
  try {
    payload = JSON.parse(base64UrlToBuffer(encodedPayload).toString("utf8"))
  } catch {
    return { ok: false, reason: "malformed" }
  }
  if (!payload || typeof payload !== "object") return { ok: false, reason: "malformed" }
  if (String(payload.algorithm ?? "").toUpperCase() !== "HMAC-SHA256") return { ok: false, reason: "wrong_algorithm" }

  const signature = base64UrlToBuffer(encodedSignature)
  const signedWithAny = usableSecrets.some((secret) => {
    const expected = createHmac("sha256", secret).update(encodedPayload).digest()
    return expected.length === signature.length && timingSafeEqual(expected, signature)
  })
  if (!signedWithAny) return { ok: false, reason: "bad_signature" }

  const userId = String(payload.user_id ?? "").trim()
  if (!userId) return { ok: false, reason: "no_user" }
  return { ok: true, payload: { ...payload, algorithm: "HMAC-SHA256", user_id: userId } as MetaSignedRequest }
}

/** Builds a signed_request the way Meta does. Used by the tests and for local checks. */
export function buildMetaSignedRequest(payload: Record<string, unknown>, secret: string) {
  const encodedPayload = bufferToBase64Url(Buffer.from(JSON.stringify(payload), "utf8"))
  const signature = bufferToBase64Url(createHmac("sha256", secret).update(encodedPayload).digest())
  return `${signature}.${encodedPayload}`
}

// ---------------------------------------------------------------------------------------------
// Data deletion confirmation codes. Meta shows the person a code and a status page link. The code
// carries when the request was handled and how many connections were removed, signed so the public
// status page can show it without keeping another table. It never contains the Instagram id.

/** Secret for confirmation codes: the same one that signs the Connect links. */
export function deletionCodeSecret(env: Record<string, string | undefined> = process.env) {
  return env.SOCIAL_OAUTH_STATE_SECRET || env.NEXTAUTH_SECRET || ""
}

/**
 * Secrets that may sign Meta's callbacks: the Instagram app secret (used for webhooks too), then an
 * optional Meta app secret in case Meta signs Instagram Login callbacks with the main app's secret.
 */
export function metaCallbackSecrets(env: Record<string, string | undefined> = process.env) {
  return [env.SOCIAL_INSTAGRAM_CLIENT_SECRET || env.SOCIAL_INSTAGRAM_APP_SECRET, env.SOCIAL_META_APP_SECRET]
}

function confirmationSignature(body: string, secret: string) {
  return createHmac("sha256", secret).update(`instagram-data-deletion:${body}`).digest("hex").slice(0, 20)
}

export function createDeletionConfirmationCode(params: { handledAt: Date; removed: number; secret: string }) {
  const body = `${Math.floor(params.handledAt.getTime() / 1000).toString(36)}x${Math.max(0, params.removed).toString(36)}`
  return `IG${body}x${confirmationSignature(body, params.secret)}`.toUpperCase()
}

export function readDeletionConfirmationCode(code: string | null | undefined, secret: string): { handledAt: Date; removed: number } | null {
  if (!secret) return null
  const value = String(code ?? "").trim().toLowerCase()
  const match = /^ig([0-9a-z]+)x([0-9a-z]+)x([0-9a-f]{20})$/.exec(value)
  if (!match) return null
  const body = `${match[1]}x${match[2]}`
  const expected = Buffer.from(confirmationSignature(body, secret), "utf8")
  const given = Buffer.from(match[3], "utf8")
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  const seconds = Number.parseInt(match[1], 36)
  const removed = Number.parseInt(match[2], 36)
  if (!Number.isFinite(seconds) || !Number.isFinite(removed)) return null
  return { handledAt: new Date(seconds * 1000), removed }
}
