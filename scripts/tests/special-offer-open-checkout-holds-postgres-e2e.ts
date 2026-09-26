import assert from "node:assert/strict"
import { db } from "../../src/lib/db"
import { abandonProviderCheckoutOperation } from "../../src/lib/payments/payment-operation-service"
import {
  SpecialOfferError,
  releaseClientOpenCheckoutsForSpecialOffer,
  reserveSpecialOfferForCheckout,
} from "../../src/lib/special-offers"

// PR #269 review, 26 Sep 2026: a customer pressed "Confirm and continue to payment" on an offer, went
// Back and picked another class, and was told "You've already started paying for this offer" for 30
// minutes, because the first checkout still held the offer. Starting a new checkout for the same
// offer now closes the customer's own unfinished one first, as discount codes already do.

const runTag = Date.now().toString(36)

async function expectOfferError(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof SpecialOfferError, `expected SpecialOfferError ${code}, got ${String(error)}`)
    assert.equal(error.code, code)
    return true
  })
}

async function main() {
  // Writes rows: only ever run against a local throwaway database.
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }

  const owner = await db.user.create({ data: { email: `owner-${runTag}@x.test`, password: "x", firstName: "O", lastName: "W" } })
  const studio = await db.studio.create({ data: { name: "QA", subdomain: `qa-offer-${runTag}`, ownerId: owner.id } })
  const makeClient = (name: string) =>
    db.client.create({ data: { studioId: studio.id, email: `${name}-${runTag}@x.test`, firstName: name, lastName: "Test" } })
  const account = await db.paymentProviderAccount.create({
    data: { studioId: studio.id, provider: "STRIPE", environment: "SANDBOX", externalMerchantAccountId: `acct_${runTag}`, label: "x", connectionType: "API_CREDENTIALS" } as never,
  })
  const offer = await db.specialOffer.create({
    data: {
      studioId: studio.id,
      name: "Come back: 4 classes",
      linkToken: `qaoffer${runTag}`.padEnd(20, "x"),
      credits: 4,
      validityDays: 60,
      prices: [{ locationId: "location", amountMinor: 4000, currency: "eur" }],
      maxRedemptions: 50,
      maxRedemptionsPerClient: 1,
    },
  })
  const reservationKey = (clientId: string, attempt: string) => `special-offer:${studio.id}:${clientId}:${attempt}`
  const reserve = (clientId: string, attempt: string) =>
    reserveSpecialOfferForCheckout({
      offerId: offer.id,
      studioId: studio.id,
      clientId,
      reservationKey: reservationKey(clientId, attempt),
      amountMinor: 4000,
      currency: "eur",
      locationId: "location",
      credits: 4,
    })
  const release = (clientId: string, attempt: string, cancelStripePaymentIntent?: () => Promise<string | null>) =>
    releaseClientOpenCheckoutsForSpecialOffer(
      { offer, clientId, reservationKey: reservationKey(clientId, attempt) },
      cancelStripePaymentIntent ? { cancelStripePaymentIntent } : {}
    )
  const holdStatus = async (id: string) => (await db.specialOfferRedemption.findUniqueOrThrow({ where: { id } })).status

  // A checkout that reached the payment step through the payment platform: payment, provider
  // operation and the offer hold attached to the payment, as create-payment-intent leaves them.
  async function openProviderCheckout(clientId: string, attempt: string, operationStatus: "REQUIRES_ACTION" | "IN_PROGRESS" = "REQUIRES_ACTION") {
    const hold = await reserve(clientId, attempt)
    const payment = await db.payment.create({
      data: { studioId: studio.id, clientId, amount: 4000, currency: "eur", status: "PROCESSING" },
    })
    await db.specialOfferRedemption.update({ where: { id: hold.redemptionId }, data: { paymentId: payment.id } })
    const operation = await db.paymentOperation.create({
      data: {
        operationKey: `booking:${studio.id}:${clientId}:${attempt}`,
        type: "CREATE_PAYMENT",
        status: operationStatus,
        requestFingerprint: attempt,
        providerAccountId: account.id,
        studioId: studio.id,
        paymentId: payment.id,
      } as never,
    })
    return { redemptionId: hold.redemptionId, paymentId: payment.id, operationId: operation.id }
  }

  // The older direct Stripe card form: an unpaid PaymentIntent and no provider operation.
  async function openCardCheckout(clientId: string, attempt: string) {
    const hold = await reserve(clientId, attempt)
    const payment = await db.payment.create({
      data: {
        studioId: studio.id,
        clientId,
        amount: 4000,
        currency: "eur",
        status: "PENDING",
        stripePaymentIntentId: `pi_${attempt}`,
        stripeProcessor: "PRIMARY",
      },
    })
    await db.specialOfferRedemption.update({ where: { id: hold.redemptionId }, data: { paymentId: payment.id } })
    return { redemptionId: hold.redemptionId, paymentId: payment.id }
  }

  // 1. Back, then another class: the unfinished checkout used to block the customer.
  const back = await makeClient("back")
  const first = await openProviderCheckout(back.id, `first${runTag}`)
  await expectOfferError(reserve(back.id, `second${runTag}`), "CHECKOUT_IN_PROGRESS")
  // Retrying the same attempt keeps its own checkout.
  await release(back.id, `first${runTag}`)
  assert.equal(await holdStatus(first.redemptionId), "RESERVED")
  // Starting a new one closes the old checkout and gives the offer back.
  await release(back.id, `second${runTag}`)
  assert.equal(await holdStatus(first.redemptionId), "RELEASED")
  assert.equal((await db.paymentOperation.findUniqueOrThrow({ where: { id: first.operationId } })).status, "CANCELED")
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: first.paymentId } })).status, "FAILED")
  await reserve(back.id, `second${runTag}`)

  // 2. A checkout the customer may be paying right now is never closed.
  const paying = await makeClient("paying")
  const busy = await openProviderCheckout(paying.id, `busy${runTag}`, "IN_PROGRESS")
  await release(paying.id, `again${runTag}`)
  assert.equal(await holdStatus(busy.redemptionId), "RESERVED")
  await expectOfferError(reserve(paying.id, `again${runTag}`), "CHECKOUT_IN_PROGRESS")

  // 3. Cancel on the payment form (or Back on the page) gives the offer back at once.
  const cancel = await makeClient("cancel")
  const cancelled = await openProviderCheckout(cancel.id, `cancel${runTag}`)
  const abandoned = await abandonProviderCheckoutOperation({ operationId: cancelled.operationId })
  assert.equal(abandoned.changed, true)
  assert.equal(await holdStatus(cancelled.redemptionId), "RELEASED")
  await reserve(cancel.id, `after${runTag}`)

  // 4. The direct Stripe card form: only released once Stripe confirms the cancel.
  const card = await makeClient("card")
  const unpaid = await openCardCheckout(card.id, `card1${runTag}`)
  await release(card.id, `card2${runTag}`, async () => "requires_payment_method")
  assert.equal(await holdStatus(unpaid.redemptionId), "RESERVED", "Stripe didn't confirm: keep the hold")
  await expectOfferError(reserve(card.id, `card2${runTag}`), "CHECKOUT_IN_PROGRESS")
  await release(card.id, `card2${runTag}`, async () => "canceled")
  assert.equal(await holdStatus(unpaid.redemptionId), "RELEASED")
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: unpaid.paymentId } })).status, "FAILED")
  await reserve(card.id, `card2${runTag}`)

  // 5. Someone else's checkout is never touched.
  const other = await makeClient("other")
  const theirs = await openCardCheckout(other.id, `theirs${runTag}`)
  await release(card.id, `card3${runTag}`, async () => "canceled")
  assert.equal(await holdStatus(theirs.redemptionId), "RESERVED")

  console.log("Special offer open checkout holds passed")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
