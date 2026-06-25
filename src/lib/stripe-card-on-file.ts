import type Stripe from "stripe"

type CardOnFileInput = {
  stripe: Stripe
  stripeAccountId: string
  customerId: string
}

type SetDefaultCardOnFileInput = CardOnFileInput & {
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
  const card = await resolveCustomerCardOnFile({
    stripe,
    stripeAccountId,
    customerId,
  })

  return card?.id || null
}

export async function resolveCustomerCardOnFile({
  stripe,
  stripeAccountId,
  customerId,
}: CardOnFileInput): Promise<StripeCardOnFile | null> {
  const customer = await stripe.customers.retrieve(customerId, {
    stripeAccount: stripeAccountId,
  })
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer)

  if (defaultPaymentMethodId) {
    if (typeof stripe.paymentMethods.retrieve !== "function") {
      return {
        id: defaultPaymentMethodId,
        brand: null,
        last4: null,
        expMonth: null,
        expYear: null,
      }
    }

    const paymentMethod = await stripe.paymentMethods.retrieve(
      defaultPaymentMethodId,
      {},
      {
        stripeAccount: stripeAccountId,
      }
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

  const paymentMethods = await stripe.paymentMethods.list(
    {
      customer: customerId,
      type: "card",
      limit: 1,
    },
    {
      stripeAccount: stripeAccountId,
    }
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
  const paymentMethod = await stripe.paymentMethods.retrieve(
    paymentMethodId,
    {},
    {
      stripeAccount: stripeAccountId,
    }
  )

  if (!paymentMethod.card) return null

  await stripe.customers.update(
    customerId,
    {
      invoice_settings: {
        default_payment_method: paymentMethod.id,
      },
    },
    {
      stripeAccount: stripeAccountId,
    }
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
