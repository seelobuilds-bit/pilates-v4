import type { NextRequest } from "next/server"
import { verifyClientTokenFromRequest } from "./client-auth"
import { resolveMobileTokenContext } from "./mobile-auth-context"

export type CreditPurchaseClientIdentity = Readonly<{
  clientId: string
  studioId: string
  source: "web" | "mobile"
}>

function isRecognizedMobileToken(decoded: {
  actorType?: unknown
  role?: unknown
  studioSubdomain?: unknown
}) {
  return (
    decoded.actorType === "USER" ||
    decoded.actorType === "CLIENT" ||
    decoded.role === "OWNER" ||
    decoded.role === "TEACHER" ||
    decoded.role === "CLIENT" ||
    typeof decoded.studioSubdomain === "string"
  )
}

/**
 * Authorize only the two customer credit-purchase endpoints for a native
 * client. This deliberately does not make a mobile bearer token valid across
 * the rest of the browser booking API.
 */
export async function resolveCreditPurchaseClientIdentity(
  request: NextRequest | Request,
  expected: { studioId: string; studioSubdomain: string }
): Promise<CreditPurchaseClientIdentity | null> {
  const authorization = request.headers.get("authorization")
  const mobile = resolveMobileTokenContext(authorization)

  if (mobile.ok && isRecognizedMobileToken(mobile.decoded)) {
    const decoded = mobile.decoded
    if (
      decoded.actorType !== "CLIENT" ||
      decoded.role !== "CLIENT" ||
      !decoded.clientId ||
      decoded.studioId !== expected.studioId ||
      decoded.studioSubdomain !== expected.studioSubdomain
    ) {
      return null
    }
    return {
      clientId: decoded.clientId,
      studioId: decoded.studioId,
      source: "mobile",
    }
  }

  const web = await verifyClientTokenFromRequest(request, expected.studioSubdomain)
  if (
    !web ||
    !web.clientId ||
    web.studioId !== expected.studioId
  ) {
    return null
  }
  return {
    clientId: web.clientId,
    studioId: web.studioId,
    source: "web",
  }
}
