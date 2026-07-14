import { db } from "@/lib/db"
import { signMobileToken } from "@/lib/mobile-auth"
import { readRyftCheckoutContext } from "@/lib/ryft-payment-safety"

function applicationBaseUrl() {
  const configured = process.env.NEXTAUTH_URL?.trim()
  const vercel = process.env.VERCEL_URL?.trim()
  const raw = configured || (vercel ? `https://${vercel}` : "")
  if (!raw) {
    throw new Error("NEXTAUTH_URL is required for captured mobile booking recovery")
  }
  const url = new URL(raw)
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error("Mobile booking recovery requires an HTTPS application URL")
  }
  url.pathname = "/"
  url.search = ""
  url.hash = ""
  return url.toString().replace(/\/$/, "")
}

/**
 * Re-enter the existing idempotent native confirmation workflow when the app
 * disappears after capture. A short-lived in-memory request token is scoped to
 * the payment's exact client and studio; the endpoint re-verifies every payment
 * and booking invariant before granting access or issuing a rollback refund.
 */
export async function recoverCapturedMobileRyftBooking(input: {
  paymentId: string
  paymentSessionId: string
}) {
  const payment = await db.payment.findUnique({
    where: { id: input.paymentId },
    include: {
      client: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          isActive: true,
        },
      },
      studio: { select: { id: true, subdomain: true } },
    },
  })
  if (
    !payment ||
    payment.provider !== "RYFT" ||
    payment.providerPaymentSessionId !== input.paymentSessionId ||
    !payment.client.isActive
  ) {
    throw new Error("Captured mobile Ryft payment ownership could not be verified")
  }
  const context = readRyftCheckoutContext(payment.checkoutContext)
  if (context.kind !== "mobile_booking") {
    throw new Error("Ryft payment is not a native mobile booking")
  }
  const token = signMobileToken(
    {
      sub: payment.client.id,
      actorType: "CLIENT",
      role: "CLIENT",
      studioId: payment.studio.id,
      studioSubdomain: payment.studio.subdomain,
      email: payment.client.email,
      firstName: payment.client.firstName,
      lastName: payment.client.lastName,
      clientId: payment.client.id,
    },
    { expiresInSeconds: 5 * 60 },
  )
  if (!token) throw new Error("Mobile authentication is not configured for recovery")

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 50_000)
  try {
    const response = await fetch(`${applicationBaseUrl()}/api/mobile/schedule/confirm-payment`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        provider: "RYFT",
        providerPaymentId: input.paymentSessionId,
        paymentSessionId: input.paymentSessionId,
        paymentId: payment.id,
      }),
      cache: "no-store",
      signal: controller.signal,
    })
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      if (typeof payload.refundStatus === "string") {
        return { outcome: "ROLLED_BACK" as const, payload }
      }
      throw new Error(
        typeof payload.error === "string"
          ? payload.error
          : `Mobile booking recovery failed with HTTP ${response.status}`,
      )
    }
    return { outcome: "FULFILLED" as const, payload }
  } finally {
    clearTimeout(timeout)
  }
}
