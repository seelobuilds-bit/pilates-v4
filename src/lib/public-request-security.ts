const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>()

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
