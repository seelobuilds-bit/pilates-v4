import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function hasCustomerCheckoutAuthority(value: unknown) {
  const authority = record(record(value).customerSaveAuthority)
  return (
    authority.version === 1 &&
    authority.allowedInitiator === "CUSTOMER" &&
    typeof authority.consentedAt === "string" &&
    typeof authority.termsTextHash === "string"
  )
}

export async function resolveCustomerInitiatedPaymentMethodForCheckout(input: {
  paymentId: string
  providerAccountId: string
  studioId: string
  locationId: string | null
  localPaymentMethodId: string
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE`
    )
    const payment = await tx.payment.findFirst({
      where: {
        id: input.paymentId,
        studioId: input.studioId,
        providerAccountId: input.providerAccountId,
        locationId: input.locationId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      select: {
        id: true,
        clientId: true,
        providerCustomerRefId: true,
        providerPaymentMethodRefId: true,
      },
    })
    if (!payment?.providerCustomerRefId) {
      throw new Error("The checkout has no matching saved-payment customer")
    }
    const method = await tx.providerPaymentMethod.findFirst({
      where: {
        id: input.localPaymentMethodId,
        providerAccountId: input.providerAccountId,
        providerCustomerId: payment.providerCustomerRefId,
        studioId: input.studioId,
        clientId: payment.clientId,
        status: "ACTIVE",
        revokedAt: null,
        deletedAt: null,
      },
      include: {
        providerCustomer: { select: { externalCustomerId: true, status: true } },
        mandates: {
          where: { status: "ACTIVE", revokedAt: null },
          select: { id: true },
          take: 1,
        },
      },
    })
    if (
      !method ||
      method.providerCustomer.status !== "ACTIVE" ||
      (!hasCustomerCheckoutAuthority(method.metadata) && method.mandates.length === 0) ||
      (payment.providerPaymentMethodRefId &&
        payment.providerPaymentMethodRefId !== method.id)
    ) {
      throw new Error("The saved payment method is no longer available")
    }
    const pinned = await tx.payment.updateMany({
      where: {
        id: payment.id,
        providerAccountId: input.providerAccountId,
        OR: [
          { providerPaymentMethodRefId: null },
          { providerPaymentMethodRefId: method.id },
        ],
      },
      data: {
        providerPaymentMethodRefId: method.id,
        collectionMethod: "CARD_ON_FILE",
      },
    })
    if (pinned.count !== 1) {
      throw new Error("The saved payment method changed before payment")
    }
    return {
      providerCustomerId: method.providerCustomer.externalCustomerId,
      providerPaymentMethodId: method.externalPaymentMethodId,
    }
  })
}
