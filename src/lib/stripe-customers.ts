import Stripe from "stripe"
import { db } from "@/lib/db"
import { resolveAccountScopedStripeCustomerId } from "./stripe-customer-logic"

export { resolveAccountScopedStripeCustomerId } from "./stripe-customer-logic"

type ConnectedCustomerInput = {
  stripe: Stripe
  stripeAccountId: string
  legacyStudioStripeAccountId?: string | null
  client: {
    id: string
    email: string
    firstName: string
    lastName: string
    studioId: string
    stripeCustomerId: string | null
  }
}

function isMissingCustomerError(error: unknown) {
  if (error instanceof Stripe.errors.StripeInvalidRequestError) {
    return error.code === "resource_missing"
  }
  return false
}

export async function ensureStripeCustomerForConnectedAccount({
  stripe,
  stripeAccountId,
  legacyStudioStripeAccountId,
  client,
}: ConnectedCustomerInput) {
  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: stripeAccountId,
      },
    },
    select: { stripeCustomerId: true },
  })
  let stripeCustomerId = resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId: client.stripeCustomerId,
    connectedAccountId: stripeAccountId,
    legacyStudioStripeAccountId,
  })

  if (stripeCustomerId) {
    try {
      const existing = await stripe.customers.retrieve(stripeCustomerId, {
        stripeAccount: stripeAccountId,
      })

      if (existing && !("deleted" in existing && existing.deleted)) {
        await db.clientStripeCustomer.upsert({
          where: {
            clientId_stripeConnectedAccountId: {
              clientId: client.id,
              stripeConnectedAccountId: stripeAccountId,
            },
          },
          create: {
            clientId: client.id,
            studioId: client.studioId,
            stripeConnectedAccountId: stripeAccountId,
            stripeCustomerId,
          },
          update: {
            stripeCustomerId,
          },
        })
        return stripeCustomerId
      }
    } catch (error) {
      if (!isMissingCustomerError(error)) {
        throw error
      }
      stripeCustomerId = null
    }
  }

  const customer = await stripe.customers.create(
    {
      email: client.email,
      name: `${client.firstName} ${client.lastName}`,
      metadata: {
        clientId: client.id,
        studioId: client.studioId,
      },
    },
    {
      stripeAccount: stripeAccountId,
    }
  )

  stripeCustomerId = customer.id

  await db.clientStripeCustomer.upsert({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: stripeAccountId,
      },
    },
    create: {
      clientId: client.id,
      studioId: client.studioId,
      stripeConnectedAccountId: stripeAccountId,
      stripeCustomerId,
    },
    update: {
      stripeCustomerId,
    },
  })

  return stripeCustomerId
}
