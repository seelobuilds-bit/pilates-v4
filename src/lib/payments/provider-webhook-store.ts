import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import type { ProviderWebhookEvent } from "./provider-types"
import {
  assertVerifiedWebhookEventScope,
  serializeProviderWebhookPayload,
} from "./provider-webhook-inbox"
import { providerWebhookDependentCapabilities } from "./provider-webhook-readiness"

export async function storeVerifiedProviderWebhookEvent(input: {
  endpointId: string
  providerAccountId: string
  studioId: string
  accountProvider: Parameters<typeof assertVerifiedWebhookEventScope>[0]["accountProvider"]
  externalMerchantAccountId: string
  event: ProviderWebhookEvent
}) {
  const event = assertVerifiedWebhookEventScope({
    accountProvider: input.accountProvider,
    externalMerchantAccountId: input.externalMerchantAccountId,
    event: input.event,
  })
  const payload = serializeProviderWebhookPayload({
    ...event.payload,
    _current: {
      version: 1,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      normalizedStatus: event.normalizedStatus,
    },
  })
  try {
    const stored = await db.$transaction(async (tx) => {
      const activeEndpoint = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT id
          FROM "ProviderWebhookEndpoint"
          WHERE id = ${input.endpointId}
            AND "providerAccountId" = ${input.providerAccountId}
            AND status IN ('PENDING', 'ACTIVE', 'ROTATING')
          FOR SHARE
        `
      )
      if (activeEndpoint.length !== 1) {
        throw new Error("Webhook endpoint is no longer active")
      }
      return tx.providerWebhookEvent.create({
        data: {
          endpointId: input.endpointId,
          providerAccountId: input.providerAccountId,
          studioId: input.studioId,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          payload: payload as Prisma.InputJsonValue,
          status: "RECEIVED",
          providerCreatedAt: event.providerCreatedAt,
        },
        select: { id: true, status: true },
      })
    })
    return { created: true as const, event: stored }
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error
    }
    const existing = await db.providerWebhookEvent.findUnique({
      where: {
        endpointId_providerEventId: {
          endpointId: input.endpointId,
          providerEventId: event.providerEventId,
        },
      },
      select: { id: true, status: true },
    })
    if (!existing) throw error
    return { created: false as const, event: existing }
  }
}

export async function markProviderWebhookEndpointVerified(input: {
  endpointId: string
  providerAccountId: string
  provider: Parameters<typeof providerWebhookDependentCapabilities>[0]
  signingSecretRef: string
  verifiedAt?: Date
}) {
  const verifiedAt = input.verifiedAt || new Date()
  await db.$transaction(async (tx) => {
    const endpoint = await tx.providerWebhookEndpoint.updateMany({
      where: {
        id: input.endpointId,
        providerAccountId: input.providerAccountId,
        signingSecretRef: input.signingSecretRef,
        status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
      },
      data: {
        status: "ACTIVE",
        lastVerifiedAt: verifiedAt,
      },
    })
    if (endpoint.count !== 1) {
      throw new Error("Webhook endpoint readiness changed during verification")
    }
    for (const capability of providerWebhookDependentCapabilities(input.provider)) {
      await tx.paymentProviderAccountCapability.updateMany({
        where: {
          providerAccountId: input.providerAccountId,
          capability,
          status: { in: ["PENDING", "AVAILABLE"] },
        },
        data: {
          status: "AVAILABLE",
          verifiedAt,
        },
      })
    }
    // A newly connected account starts closed and cannot receive a route until a
    // real provider event proves the current webhook credential. Unlock only an
    // account that has never owned any route. An account that a studio stopped or
    // switched away from has route history and must never be re-enabled merely
    // because a late webhook arrives.
    const routeHistoryCount = await tx.paymentRoute.count({
      where: { providerAccountId: input.providerAccountId },
    })
    if (routeHistoryCount === 0) {
      await tx.paymentProviderAccount.updateMany({
        where: {
          id: input.providerAccountId,
          status: "ACTIVE",
          acceptsNewPayments: false,
        },
        data: { acceptsNewPayments: true },
      })
    }
  })
  return Object.freeze({ status: "ACTIVE" as const, verifiedAt })
}
