import assert from "node:assert/strict"
import type Stripe from "stripe"
import {
  requireCustomerCardOnFilePaymentMethod,
  resolveCustomerCardOnFilePaymentMethod,
} from "../../src/lib/stripe-card-on-file"

function createStripeFixture(options: {
  defaultPaymentMethod?: string | { id: string } | null
  listedPaymentMethods?: string[]
}) {
  let listCalls = 0

  const stripe = {
    customers: {
      retrieve: async () => ({
        id: "cus_test",
        object: "customer",
        invoice_settings: {
          default_payment_method: options.defaultPaymentMethod ?? null,
        },
      }),
    },
    paymentMethods: {
      retrieve: async (id: string) => ({
        id,
        card: {
          brand: "visa",
          last4: "4242",
          exp_month: 12,
          exp_year: 2030,
        },
      }),
      list: async () => {
        listCalls += 1
        return {
          data: (options.listedPaymentMethods || []).map((id) => ({
            id,
            card: {
              brand: "visa",
              last4: "4242",
              exp_month: 12,
              exp_year: 2030,
            },
          })),
        }
      },
    },
  } as unknown as Stripe

  return {
    stripe,
    getListCalls: () => listCalls,
  }
}

async function main() {
  const defaultString = createStripeFixture({ defaultPaymentMethod: "pm_default" })
  assert.equal(
    await resolveCustomerCardOnFilePaymentMethod({
      stripe: defaultString.stripe,
      stripeAccountId: "acct_test",
      customerId: "cus_test",
    }),
    "pm_default"
  )
  assert.equal(defaultString.getListCalls(), 0)

  const defaultObject = createStripeFixture({ defaultPaymentMethod: { id: "pm_object" } })
  assert.equal(
    await resolveCustomerCardOnFilePaymentMethod({
      stripe: defaultObject.stripe,
      stripeAccountId: "acct_test",
      customerId: "cus_test",
    }),
    "pm_object"
  )

  const fallback = createStripeFixture({ listedPaymentMethods: ["pm_first", "pm_second"] })
  assert.equal(
    await requireCustomerCardOnFilePaymentMethod({
      stripe: fallback.stripe,
      stripeAccountId: "acct_test",
      customerId: "cus_test",
    }),
    "pm_first"
  )
  assert.equal(fallback.getListCalls(), 1)

  const missing = createStripeFixture({})
  await assert.rejects(
    () =>
      requireCustomerCardOnFilePaymentMethod({
        stripe: missing.stripe,
        stripeAccountId: "acct_test",
        customerId: "cus_test",
      }),
    /No card on file/
  )

  console.log("stripe card-on-file logic passed")
}

void main()
