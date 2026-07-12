import Stripe from "stripe"
import { db } from "@/lib/db"
import { resolveAccountScopedStripeCustomerId } from "./stripe-customer-logic"
import {
  getStripeRequestOptions,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeRuntime,
} from "./stripe-payment-processor"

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

type RuntimeCustomerInput = {
  runtime: StripeRuntime
  legacyStudioStripeAccountId?: string | null
  client: ConnectedCustomerInput["client"]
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
  return ensureStripeCustomerForRuntime({
    runtime: {
      processor: STRIPE_PROCESSOR_PRIMARY,
      stripe,
      accountScopeId: stripeAccountId,
      connectedAccountId: stripeAccountId,
      publishableKey: "",
    },
    legacyStudioStripeAccountId,
    client,
  })
}

export async function ensureStripeCustomerForRuntime({
  runtime,
  legacyStudioStripeAccountId,
  client,
}: RuntimeCustomerInput) {
  const stripeAccountScopeId = runtime.accountScopeId
  if (!stripeAccountScopeId) {
    throw new Error("Stripe customer account scope is missing")
  }

  const mappedCustomer = await db.clientStripeCustomer.findUnique({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: stripeAccountScopeId,
      },
    },
    select: { stripeCustomerId: true },
  })
  let stripeCustomerId = resolveAccountScopedStripeCustomerId({
    mappedCustomerId: mappedCustomer?.stripeCustomerId,
    legacyCustomerId:
      runtime.processor === STRIPE_PROCESSOR_PRIMARY ? client.stripeCustomerId : null,
    connectedAccountId: runtime.connectedAccountId,
    legacyStudioStripeAccountId,
  })

  if (stripeCustomerId) {
    try {
      const existing = await runtime.stripe.customers.retrieve(
        stripeCustomerId,
        getStripeRequestOptions(runtime)
      )

      if (existing && !("deleted" in existing && existing.deleted)) {
        await db.clientStripeCustomer.upsert({
          where: {
            clientId_stripeConnectedAccountId: {
              clientId: client.id,
              stripeConnectedAccountId: stripeAccountScopeId,
            },
          },
          create: {
            clientId: client.id,
            studioId: client.studioId,
            stripeConnectedAccountId: stripeAccountScopeId,
            stripeCustomerId,
            stripeProcessor: runtime.processor,
          },
          update: {
            stripeCustomerId,
            stripeProcessor: runtime.processor,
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

  const customer = await runtime.stripe.customers.create(
    {
      email: client.email,
      name: `${client.firstName} ${client.lastName}`,
      metadata: {
        clientId: client.id,
        studioId: client.studioId,
      },
    },
    getStripeRequestOptions(runtime)
  )

  stripeCustomerId = customer.id

  await db.clientStripeCustomer.upsert({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: stripeAccountScopeId,
      },
    },
    create: {
      clientId: client.id,
      studioId: client.studioId,
      stripeConnectedAccountId: stripeAccountScopeId,
      stripeCustomerId,
      stripeProcessor: runtime.processor,
    },
    update: {
      stripeCustomerId,
      stripeProcessor: runtime.processor,
    },
  })

  return stripeCustomerId
}
