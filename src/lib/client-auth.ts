import type { NextRequest } from "next/server"
import { cookies } from "next/headers"
import { verify, sign } from "jsonwebtoken"
import { db } from "./db"
import { isClientLoginPayload } from "./login-token-payloads"

// SECURITY: JWT_SECRET must be set in production
const JWT_SECRET = process.env.JWT_SECRET

export interface ClientTokenPayload {
  clientId: string
  studioId: string
  email: string
  iat?: number
  exp?: number
}

function decodeClientToken(token: string): ClientTokenPayload | null {
  if (!JWT_SECRET) {
    console.error("CRITICAL: JWT_SECRET environment variable is not set")
    return null
  }

  try {
    const decoded = verify(token, JWT_SECRET)
    return isClientLoginPayload(decoded) ? decoded : null
  } catch (error) {
    console.error("Token verification failed:", error)
    return null
  }
}

async function requireActiveClient(payload: ClientTokenPayload | null) {
  if (!payload) return null
  const client = await db.client.findFirst({
    where: {
      id: payload.clientId,
      studioId: payload.studioId,
      isActive: true,
    },
    select: { id: true },
  })
  return client ? payload : null
}

/**
 * Verify client JWT token from cookies
 * Returns null if token is invalid or JWT_SECRET is not configured
 */
export async function verifyClientToken(subdomain: string): Promise<ClientTokenPayload | null> {
  try {
    const cookieStore = await cookies()
    const token = cookieStore.get(`client_token_${subdomain}`)?.value

    if (!token) {
      return null
    }

    return await requireActiveClient(decodeClientToken(token))
  } catch (error) {
    console.error("Token verification failed:", error)
    return null
  }
}

export function verifyClientTokenValue(token: string | null | undefined): ClientTokenPayload | null {
  if (!token) return null
  return decodeClientToken(token)
}

/** Like verifyClientTokenValue, but only for a member the studio has not removed. */
export async function verifyActiveClientTokenValue(token: string | null | undefined): Promise<ClientTokenPayload | null> {
  if (!token) return null
  return requireActiveClient(decodeClientToken(token))
}

export async function verifyClientTokenFromRequest(
  request: NextRequest | Request,
  subdomain: string
): Promise<ClientTokenPayload | null> {
  const authHeader =
    "headers" in request && typeof request.headers?.get === "function"
      ? request.headers.get("authorization")
      : null
  const bearerToken =
    typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null

  if (bearerToken) {
    // An explicit bearer token is the browser's chosen identity. Never fall
    // back to a cookie when that token is expired or invalid: doing so can
    // silently switch accounts in embedded/in-app browser flows.
    return await requireActiveClient(verifyClientTokenValue(bearerToken))
  }

  return verifyClientToken(subdomain)
}

/**
 * Create a client JWT token
 */
export function createClientToken(payload: Omit<ClientTokenPayload, 'iat' | 'exp'>): string | null {
  if (!JWT_SECRET) {
    console.error("CRITICAL: JWT_SECRET environment variable is not set")
    return null
  }

  return sign(payload, JWT_SECRET, { expiresIn: "7d" })
}

/**
 * Check if JWT_SECRET is configured
 */
export function isJWTConfigured(): boolean {
  return !!JWT_SECRET
}
