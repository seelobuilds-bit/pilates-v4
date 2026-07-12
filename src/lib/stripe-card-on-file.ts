import type Stripe from "stripe"
import {
  getStripeRequestOptions,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeRuntime,
} from "./stripe-payment-processor"

type CardOnFileInput = {
  stripe: Stripe
  stripeAccountId: string
  customerId: string
}

type SetDefaultCardOnFileInput = CardOnFileInput & {
  paymentMethodId: string
}

type RuntimeCardOnFileInput = {
  runtime: StripeRuntime
  customerId: string
}

type RuntimeSetDefaultCardOnFileInput = RuntimeCardOnFileInput & {
  paymentMethodId: string
}

export type StripeCardOnFile = {
  id: string
  brand: string | null
  last4: string | null
  expMonth: number | null
  expYear: number | null
}

function getDefaultPaymentMethodId(customer: Stripe.Response<Stripe.Customer | Stripe.DeletedCustomer>) {
  if ("deleted" in customer && customer.deleted) return null

  const defaultPaymentMethod = customer.invoice_settings?.default_payment_method
  if (!defaultPaymentMethod) return null

  if (typeof defaultPaymentMethod === "string") {
    return defaultPaymentMethod
  }

  return defaultPaymentMethod.id || null
}

export async function resolveCustomerCardOnFilePaymentMethod({
  stripe,
  stripeAccountId,
  customerId,
}: CardOnFileInput) {
  const card = await resolveCustomerCardOnFileForRuntime({
    runtime: primaryRuntime(stripe, stripeAccountId),
    customerId,
  })

  return card?.id || null
}

export async function resolveCustomerCardOnFile({
  stripe,
  stripeAccountId,
  customerId,
}: CardOnFileInput): Promise<StripeCardOnFile | null> {
  return resolveCustomerCardOnFileForRuntime({
    runtime: primaryRuntime(stripe, stripeAccountId),
    customerId,
  })
}

export async function resolveCustomerCardOnFileForRuntime({
  runtime,
  customerId,
}: RuntimeCardOnFileInput): Promise<StripeCardOnFile | null> {
  const customer = await runtime.stripe.customers.retrieve(
    customerId,
    getStripeRequestOptions(runtime)
  )
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer)

  if (defaultPaymentMethodId) {
    if (typeof runtime.stripe.paymentMethods.retrieve !== "function") {
      return {
        id: defaultPaymentMethodId,
        brand: null,
        last4: null,
        expMonth: null,
        expYear: null,
      }
    }

    const paymentMethod = await runtime.stripe.paymentMethods.retrieve(
      defaultPaymentMethodId,
      {},
      getStripeRequestOptions(runtime)
    )
    if (paymentMethod.card) {
      return {
        id: paymentMethod.id,
        brand: paymentMethod.card.brand || null,
        last4: paymentMethod.card.last4 || null,
        expMonth: paymentMethod.card.exp_month || null,
        expYear: paymentMethod.card.exp_year || null,
      }
    }
    return {
      id: paymentMethod.id,
      brand: null,
      last4: null,
      expMonth: null,
      expYear: null,
    }
  }

  const paymentMethods = await runtime.stripe.paymentMethods.list(
    {
      customer: customerId,
      type: "card",
      limit: 1,
    },
    getStripeRequestOptions(runtime)
  )

  const paymentMethod = paymentMethods.data[0]
  if (!paymentMethod) return null

  return {
    id: paymentMethod.id,
    brand: paymentMethod.card?.brand || null,
    last4: paymentMethod.card?.last4 || null,
    expMonth: paymentMethod.card?.exp_month || null,
    expYear: paymentMethod.card?.exp_year || null,
  }
}

export async function setCustomerDefaultCardOnFile({
  stripe,
  stripeAccountId,
  customerId,
  paymentMethodId,
}: SetDefaultCardOnFileInput): Promise<StripeCardOnFile | null> {
  return setCustomerDefaultCardOnFileForRuntime({
    runtime: primaryRuntime(stripe, stripeAccountId),
    customerId,
    paymentMethodId,
  })
}

export async function setCustomerDefaultCardOnFileForRuntime({
  runtime,
  customerId,
  paymentMethodId,
}: RuntimeSetDefaultCardOnFileInput): Promise<StripeCardOnFile | null> {
  const paymentMethod = await runtime.stripe.paymentMethods.retrieve(
    paymentMethodId,
    {},
    getStripeRequestOptions(runtime)
  )

  if (!paymentMethod.card) return null

  await runtime.stripe.customers.update(
    customerId,
    {
      invoice_settings: {
        default_payment_method: paymentMethod.id,
      },
    },
    getStripeRequestOptions(runtime)
  )

  return {
    id: paymentMethod.id,
    brand: paymentMethod.card.brand || null,
    last4: paymentMethod.card.last4 || null,
    expMonth: paymentMethod.card.exp_month || null,
    expYear: paymentMethod.card.exp_year || null,
  }
}

export async function requireCustomerCardOnFilePaymentMethod(input: CardOnFileInput) {
  const paymentMethodId = await resolveCustomerCardOnFilePaymentMethod(input)

  if (!paymentMethodId) {
    throw new Error("No card on file for this client")
  }

  return paymentMethodId
}

export async function requireCustomerCardOnFilePaymentMethodForRuntime(
  input: RuntimeCardOnFileInput
) {
  const paymentMethodId = await resolveCustomerCardOnFilePaymentMethodForRuntime(input)

  if (!paymentMethodId) {
    throw new Error("No card on file for this client")
  }

  return paymentMethodId
}

export async function resolveCustomerCardOnFilePaymentMethodForRuntime(
  input: RuntimeCardOnFileInput
) {
  const card = await resolveCustomerCardOnFileForRuntime(input)
  return card?.id || null
}

function primaryRuntime(stripe: Stripe, stripeAccountId: string): StripeRuntime {
  return {
    processor: STRIPE_PROCESSOR_PRIMARY,
    stripe,
    accountScopeId: stripeAccountId,
    connectedAccountId: stripeAccountId,
    publishableKey: "",
  }
}
