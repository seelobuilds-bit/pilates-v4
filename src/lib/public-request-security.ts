import { createHash } from "node:crypto"

const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>()
const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60_000
const PASSWORD_RESET_EMAIL_COOLDOWN_MS = 10 * 60_000

export function getClientIpAddress(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip") || ""
  return forwardedFor.split(",")[0]?.trim() || "unknown"
}

export function isSameOriginPost(request: Request) {
  const origin = request.headers.get("origin")
  if (!origin) return true

  try {
    return new URL(origin).origin === new URL(request.url).origin
  } catch {
    return false
  }
}

export function buildPublicRateLimitKey(scope: string, request: Request) {
  return `${scope}:${getClientIpAddress(request)}`
}

export function normalizePublicEmail(value: unknown) {
  if (typeof value !== "string") return ""
  return value.trim().toLowerCase()
}

export function buildHashedPublicRateLimitKey(scope: string, value: string) {
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 24)
  return `${scope}:${digest}`
}

export function shouldSendPasswordResetEmail(resetTokenExpiry: Date | string | null | undefined, now = Date.now()) {
  if (!resetTokenExpiry) return true

  const expiresAt = resetTokenExpiry instanceof Date
    ? resetTokenExpiry.getTime()
    : new Date(resetTokenExpiry).getTime()
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return true
  // A link that lasts longer than a reset link is a set-up link (7 days for staff, 30 for members).
  // "Forgot password" must still send: before November 2026 it silently sent nothing until the
  // set-up link ran out, so members added by hand could not get in.
  if (expiresAt > now + PASSWORD_RESET_TOKEN_TTL_MS + 60_000) return true

  return expiresAt <= now + PASSWORD_RESET_TOKEN_TTL_MS - PASSWORD_RESET_EMAIL_COOLDOWN_MS
}

export function checkPublicRateLimit(params: {
  key: string
  limit: number
  windowMs: number
  now?: number
}) {
  const now = params.now ?? Date.now()
  const existing = rateLimitBuckets.get(params.key)

  if (!existing || existing.resetAt <= now) {
    const resetAt = now + params.windowMs
    rateLimitBuckets.set(params.key, { count: 1, resetAt })
    return { allowed: true, remaining: Math.max(params.limit - 1, 0), retryAfterSeconds: 0 }
  }

  if (existing.count >= params.limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    }
  }

  existing.count += 1
  rateLimitBuckets.set(params.key, existing)
  return {
    allowed: true,
    remaining: Math.max(params.limit - existing.count, 0),
    retryAfterSeconds: 0,
  }
}
