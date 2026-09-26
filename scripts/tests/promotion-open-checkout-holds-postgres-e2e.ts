import assert from "node:assert/strict"
import { db } from "../../src/lib/db"
import { abandonProviderCheckoutOperation } from "../../src/lib/payments/payment-operation-service"
import {
  PromotionError,
  previewPromotionForCheckout,
  releaseClientOpenCheckoutsForPromotion,
  reservePromotionForCheckout,
} from "../../src/lib/promotions"

// Reformed, 26 Sep 2026: a client reached the payment step with COMEBACK15,
// refreshed the page, and was told "You have already used this discount code"
// because the unfinished checkout still held the code for 30 minutes.

const runTag = Date.now().toString(36)

async function expectPromotionError(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof PromotionError, `expected PromotionError ${code}, got ${String(error)}`)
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
  const studio = await db.studio.create({ data: { name: "QA", subdomain: `qa-promo-${runTag}`, ownerId: owner.id } })
  const client = await db.client.create({ data: { studioId: studio.id, email: `c-${runTag}@x.test`, firstName: "C", lastName: "Test" } })
  const otherClient = await db.client.create({ data: { studioId: studio.id, email: `o-${runTag}@x.test`, firstName: "O", lastName: "Test" } })
  const account = await db.paymentProviderAccount.create({
    data: { studioId: studio.id, provider: "STRIPE", environment: "SANDBOX", externalMerchantAccountId: `acct_${runTag}`, label: "x", connectionType: "API_CREDENTIALS" } as never,
  })
  const makePromotion = (code: string, maxRedemptionsPerClient: number) =>
    db.promotion.create({
      data: {
        studioId: studio.id,
        name: "Winback Offer",
        code,
        normalizedCode: code,
        active: true,
        discountType: "PERCENT_OFF",
        percentOff: 15,
        appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"],
        locationIds: [],
        classTypeIds: [],
        maxRedemptions: 100,
        maxRedemptionsPerClient,
        newClientsOnly: false,
      } as never,
    })
  const promotion = await makePromotion(`BACK${runTag}`.slice(0, 20).toUpperCase(), 1)
  const checkoutInput = (clientId: string) => ({
    studioId: studio.id,
    clientId,
    bookingType: "PACK" as const,
    locationId: "location",
    classTypeId: "class-type",
    currency: "eur",
    subtotalMinor: 10000,
  })

  // A checkout that reached the card form: payment, provider operation and a
  // code hold attached to the payment, as create-payment-intent leaves them.
  async function openCheckout(input: {
    code: string
    clientId: string
    attempt: string
    operationStatus?: "REQUIRES_ACTION" | "IN_PROGRESS" | "SUCCEEDED"
  }) {
    const reservationKey = `booking-promo:${studio.id}:${input.clientId}:${input.attempt}`
    const hold = await reservePromotionForCheckout({
      ...checkoutInput(input.clientId),
      code: input.code,
      reservationKey,
    })
    const payment = await db.payment.create({
      data: { studioId: studio.id, clientId: input.clientId, amount: 8500, currency: "eur", status: "PROCESSING" },
    })
    await db.promotionRedemption.update({ where: { id: hold.redemptionId }, data: { paymentId: payment.id } })
    const operation = await db.paymentOperation.create({
      data: {
        operationKey: `booking:${studio.id}:${input.clientId}:${input.attempt}`,
        type: "CREATE_PAYMENT",
        status: input.operationStatus || "REQUIRES_ACTION",
        requestFingerprint: input.attempt,
        providerAccountId: account.id,
        studioId: studio.id,
        paymentId: payment.id,
      } as never,
    })
    return { reservationKey, redemptionId: hold.redemptionId, paymentId: payment.id, operationId: operation.id }
  }
  const holdStatus = async (id: string) =>
    (await db.promotionRedemption.findUniqueOrThrow({ where: { id } })).status

  // 1. Refresh: the unfinished checkout no longer blocks the same client.
  const first = await openCheckout({ code: promotion.code, clientId: client.id, attempt: `first${runTag}` })
  const preview = await previewPromotionForCheckout(promotion.code, checkoutInput(client.id))
  assert.equal(preview.finalAmountMinor, 8500)

  // Retrying the same attempt keeps its own checkout open.
  await releaseClientOpenCheckoutsForPromotion({
    studioId: studio.id,
    clientId: client.id,
    code: promotion.code,
    reservationKey: first.reservationKey,
  })
  assert.equal(await holdStatus(first.redemptionId), "RESERVED")

  // Starting the new checkout closes the old one and gives the code back.
  const secondKey = `booking-promo:${studio.id}:${client.id}:second${runTag}`
  await releaseClientOpenCheckoutsForPromotion({
    studioId: studio.id,
    clientId: client.id,
    code: promotion.code,
    reservationKey: secondKey,
  })
  assert.equal(await holdStatus(first.redemptionId), "RELEASED")
  assert.equal((await db.paymentOperation.findUniqueOrThrow({ where: { id: first.operationId } })).status, "CANCELED")
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: first.paymentId } })).status, "FAILED")
  const second = await reservePromotionForCheckout({
    ...checkoutInput(client.id),
    code: promotion.code,
    reservationKey: secondKey,
  })
  assert.equal(second.discountAmountMinor, 1500)
  // The code really is in use now for anyone else's checkout of this client.
  await releaseClientOpenCheckoutsForPromotion({
    studioId: studio.id,
    clientId: client.id,
    code: promotion.code,
    reservationKey: `booking-promo:${studio.id}:${client.id}:third${runTag}`,
  })
  await expectPromotionError(
    reservePromotionForCheckout({
      ...checkoutInput(client.id),
      code: promotion.code,
      reservationKey: `booking-promo:${studio.id}:${client.id}:third${runTag}`,
    }),
    "CLIENT_LIMIT_REACHED"
  )

  // 2. A checkout the client may already be paying is never closed.
  const payingPromotion = await makePromotion(`PAY${runTag}`.slice(0, 20).toUpperCase(), 1)
  for (const operationStatus of ["IN_PROGRESS", "SUCCEEDED"] as const) {
    const payingClient = await db.client.create({ data: { studioId: studio.id, email: `p-${operationStatus}-${runTag}@x.test`, firstName: "P", lastName: "Test" } })
    const paying = await openCheckout({ code: payingPromotion.code, clientId: payingClient.id, attempt: `pay${operationStatus}${runTag}`, operationStatus })
    await expectPromotionError(
      previewPromotionForCheckout(payingPromotion.code, checkoutInput(payingClient.id)),
      "CLIENT_LIMIT_REACHED"
    )
    await releaseClientOpenCheckoutsForPromotion({
      studioId: studio.id,
      clientId: payingClient.id,
      code: payingPromotion.code,
      reservationKey: `booking-promo:${studio.id}:${payingClient.id}:again${runTag}`,
    })
    assert.equal(await holdStatus(paying.redemptionId), "RESERVED")
    assert.equal((await db.paymentOperation.findUniqueOrThrow({ where: { id: paying.operationId } })).status, operationStatus)
  }

  // 3. Pressing Cancel on the payment form gives the code back at once.
  const cancelPromotion = await makePromotion(`CXL${runTag}`.slice(0, 20).toUpperCase(), 1)
  const cancelled = await openCheckout({ code: cancelPromotion.code, clientId: otherClient.id, attempt: `cancel${runTag}` })
  const abandoned = await abandonProviderCheckoutOperation({ operationId: cancelled.operationId })
  assert.equal(abandoned.changed, true)
  assert.equal(await holdStatus(cancelled.redemptionId), "RELEASED")
  const afterCancel = await previewPromotionForCheckout(cancelPromotion.code, checkoutInput(otherClient.id))
  assert.equal(afterCancel.discountAmountMinor, 1500)

  // 4. A code allowed twice per client: a second open checkout is within the
  // limit, so the first one is left alone.
  const twicePromotion = await makePromotion(`TWO${runTag}`.slice(0, 20).toUpperCase(), 2)
  const twiceClient = await db.client.create({ data: { studioId: studio.id, email: `t-${runTag}@x.test`, firstName: "T", lastName: "Test" } })
  const twiceFirst = await openCheckout({ code: twicePromotion.code, clientId: twiceClient.id, attempt: `twice1${runTag}` })
  await releaseClientOpenCheckoutsForPromotion({
    studioId: studio.id,
    clientId: twiceClient.id,
    code: twicePromotion.code,
    reservationKey: `booking-promo:${studio.id}:${twiceClient.id}:twice2${runTag}`,
  })
  assert.equal(await holdStatus(twiceFirst.redemptionId), "RESERVED")

  // 5. The older direct Stripe card form (Riverflow): an unpaid PaymentIntent
  // with no provider operation. Stripe must confirm the cancel first.
  async function openCardCheckout(code: string, clientId: string, attempt: string, status: "PENDING" | "FAILED") {
    const hold = await reservePromotionForCheckout({
      ...checkoutInput(clientId),
      code,
      reservationKey: `booking-promo:${studio.id}:${clientId}:${attempt}`,
    })
    const payment = await db.payment.create({
      data: {
        studioId: studio.id,
        clientId,
        amount: 8500,
        currency: "eur",
        status,
        stripePaymentIntentId: `pi_${attempt}`,
        stripeProcessor: "BACKUP",
        failureMessage: status === "FAILED" ? "Your card was declined." : null,
      },
    })
    await db.promotionRedemption.update({ where: { id: hold.redemptionId }, data: { paymentId: payment.id } })
    return { redemptionId: hold.redemptionId, paymentId: payment.id }
  }
  const cardPromotion = await makePromotion(`CARD${runTag}`.slice(0, 20).toUpperCase(), 1)
  const cardClient = async (label: string) =>
    db.client.create({ data: { studioId: studio.id, email: `${label}-${runTag}@x.test`, firstName: label, lastName: "Test" } })
  const cancelledIntents: string[] = []
  const stripeSays = (status: string | null) => async (payment: { stripePaymentIntentId: string }) => {
    cancelledIntents.push(payment.stripePaymentIntentId)
    return status
  }
  const releaseFor = (clientId: string, attempt: string, status: string | null | "throw") =>
    releaseClientOpenCheckoutsForPromotion(
      { studioId: studio.id, clientId, code: cardPromotion.code, reservationKey: `booking-promo:${studio.id}:${clientId}:${attempt}` },
      {
        cancelStripePaymentIntent:
          status === "throw"
            ? async () => {
                throw new Error("Stripe unavailable")
              }
            : stripeSays(status),
      }
    )

  // Left the card form: Stripe cancels it, the code comes back.
  const leaver = await cardClient("leaver")
  const left = await openCardCheckout(cardPromotion.code, leaver.id, `left${runTag}`, "PENDING")
  const leaverPreview = await previewPromotionForCheckout(cardPromotion.code, checkoutInput(leaver.id))
  assert.equal(leaverPreview.discountAmountMinor, 1500)
  await releaseFor(leaver.id, `left2${runTag}`, "canceled")
  assert.deepEqual(cancelledIntents, [`pi_left${runTag}`])
  assert.equal(await holdStatus(left.redemptionId), "RELEASED")
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: left.paymentId } })).status, "FAILED")
  await reservePromotionForCheckout({
    ...checkoutInput(leaver.id),
    code: cardPromotion.code,
    reservationKey: `booking-promo:${studio.id}:${leaver.id}:left2${runTag}`,
  })

  // A declined card leaves the PaymentIntent open: also closed and released,
  // keeping the decline message.
  const declined = await cardClient("declined")
  const decline = await openCardCheckout(cardPromotion.code, declined.id, `decl${runTag}`, "FAILED")
  await releaseFor(declined.id, `decl2${runTag}`, "canceled")
  assert.equal(await holdStatus(decline.redemptionId), "RELEASED")
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: decline.paymentId } })).failureMessage, "Your card was declined.")

  // Stripe says it was paid (webhook not in yet): the hold stays and counts.
  const paid = await cardClient("paid")
  const paidCheckout = await openCardCheckout(cardPromotion.code, paid.id, `paid${runTag}`, "PENDING")
  await releaseFor(paid.id, `paid2${runTag}`, "succeeded")
  assert.equal(await holdStatus(paidCheckout.redemptionId), "RESERVED")
  await expectPromotionError(
    reservePromotionForCheckout({
      ...checkoutInput(paid.id),
      code: cardPromotion.code,
      reservationKey: `booking-promo:${studio.id}:${paid.id}:paid2${runTag}`,
    }),
    "CLIENT_LIMIT_REACHED"
  )

  // Stripe unreachable: nothing breaks, the hold simply stays.
  const offline = await cardClient("offline")
  const offlineCheckout = await openCardCheckout(cardPromotion.code, offline.id, `off${runTag}`, "PENDING")
  await releaseFor(offline.id, `off2${runTag}`, "throw")
  assert.equal(await holdStatus(offlineCheckout.redemptionId), "RESERVED")

  console.log("Promotion open-checkout hold logic passed")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
