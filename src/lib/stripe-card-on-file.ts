import type Stripe from "stripe"

type CardOnFileInput = {
  stripe: Stripe
  stripeAccountId: string
  customerId: string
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
  const customer = await stripe.customers.retrieve(customerId, {
    stripeAccount: stripeAccountId,
  })
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer)

  if (defaultPaymentMethodId) {
    return defaultPaymentMethodId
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

  return paymentMethods.data[0]?.id || null
}

export async function requireCustomerCardOnFilePaymentMethod(input: CardOnFileInput) {
  const paymentMethodId = await resolveCustomerCardOnFilePaymentMethod(input)

  if (!paymentMethodId) {
    throw new Error("No card on file for this client")
  }

  return paymentMethodId
}
