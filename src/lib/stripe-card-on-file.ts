import type Stripe from "stripe"

type CardOnFileInput = {
  stripe: Stripe
  stripeAccountId: string
  customerId: string
}

export type CustomerCardOnFile = {
  id: string
  brand: string | null
  last4: string | null
  expMonth: number | null
  expYear: number | null
  isDefault: boolean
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

export async function resolveCustomerCardOnFilePaymentMethodDetails({
  stripe,
  stripeAccountId,
  customerId,
}: CardOnFileInput) {
  const customer = await stripe.customers.retrieve(customerId, {
    stripeAccount: stripeAccountId,
  })
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer)

  if (defaultPaymentMethodId) {
    const paymentMethod = await stripe.paymentMethods.retrieve(defaultPaymentMethodId, {
      stripeAccount: stripeAccountId,
    })
    return {
      id: paymentMethod.id,
      brand: paymentMethod.card?.brand || null,
      last4: paymentMethod.card?.last4 || null,
      expMonth: paymentMethod.card?.exp_month || null,
      expYear: paymentMethod.card?.exp_year || null,
      isDefault: true,
    } satisfies CustomerCardOnFile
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
    isDefault: false,
  } satisfies CustomerCardOnFile
}

export async function resolveCustomerCardOnFilePaymentMethod(input: CardOnFileInput) {
  const paymentMethod = await resolveCustomerCardOnFilePaymentMethodDetails(input)
  return paymentMethod?.id || null
}

export async function requireCustomerCardOnFilePaymentMethod(input: CardOnFileInput) {
  const paymentMethodId = await resolveCustomerCardOnFilePaymentMethod(input)

  if (!paymentMethodId) {
    throw new Error("No card on file for this client")
  }

  return paymentMethodId
}
