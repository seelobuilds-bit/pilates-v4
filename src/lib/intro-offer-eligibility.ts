// Who may buy the intro (welcome) offer. Each studio chooses in Marketing › Offers › Welcome offer:
//   - "not_bought_before" (the default for every studio): anyone who has never bought the intro
//     offer, including people who have already been to a drop-in class or bought a pack;
//   - "new_customers_only": only before their first booking (how it always worked before).
// A fully refunded intro doesn't count as bought. Every place that sells the intro (booking page,
// website embed, phone app, payment confirmation) asks this one module.

import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { getIntroOfferEligibility, type IntroOfferEligibility } from "./booking-flow-config"

type Reader = Pick<Prisma.TransactionClient, "booking" | "clientCreditGrant" | "payment">
type ConfigReader = Pick<Prisma.TransactionClient, "studioAppConfig">

export { getIntroOfferEligibility, type IntroOfferEligibility }

export const INTRO_ALREADY_BOUGHT_MESSAGE = "Sorry, the intro offer can only be bought once, and you've already had it."
export const INTRO_NEW_CUSTOMERS_ONLY_MESSAGE = "Sorry, intro offers are only available before your first booking."

export function introIneligibleMessage(rule: IntroOfferEligibility) {
  return rule === "new_customers_only" ? INTRO_NEW_CUSTOMERS_ONLY_MESSAGE : INTRO_ALREADY_BOUGHT_MESSAGE
}

const COUNTED_PAYMENT_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED"] as const

/**
 * True when the customer has bought the intro offer before. Looks for an intro credit grant
 * (credits-only purchases mark it; book-and-pay purchases are found through their payment; older
 * imported intros only have the name) and for a paid intro payment. `excludePaymentId` is the
 * checkout being paid right now, so it never counts against itself.
 */
export async function clientHasBoughtIntroOffer(
  tx: Reader,
  input: { studioId: string; clientId: string; excludePaymentId?: string | null }
) {
  const notThisPayment = input.excludePaymentId
    ? [{ paymentId: null }, { paymentId: { not: input.excludePaymentId } }]
    : null
  const [grant, payment] = await Promise.all([
    tx.clientCreditGrant.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        kind: ClientCreditGrantKind.PACK,
        status: { notIn: ["REFUNDED", "VOID"] },
        AND: [
          ...(notThisPayment ? [{ OR: notThisPayment }] : []),
          {
            OR: [
              { metadata: { path: ["bookingType"], equals: "intro" } },
              { payment: { bookingSettlementPlan: { path: ["bookingType"], equals: "intro" } } },
              // Older intros (imported, or bought before purchases recorded their type) only carry the name.
              { title: { startsWith: "intro", mode: "insensitive" } },
            ],
          },
        ],
      },
      select: { id: true },
    }),
    tx.payment.findFirst({
      where: {
        studioId: input.studioId,
        clientId: input.clientId,
        status: { in: [...COUNTED_PAYMENT_STATUSES] },
        bookingSettlementPlan: { path: ["bookingType"], equals: "intro" },
        ...(input.excludePaymentId ? { id: { not: input.excludePaymentId } } : {}),
      },
      select: { id: true },
    }),
  ])
  return Boolean(grant || payment)
}

async function clientHasAnyBooking(tx: Reader, input: { studioId: string; clientId: string; excludePaymentId?: string | null }) {
  const booking = await tx.booking.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      status: { not: "CANCELLED" },
      ...(input.excludePaymentId ? { OR: [{ paymentId: null }, { paymentId: { not: input.excludePaymentId } }] } : {}),
    },
    select: { id: true },
  })
  return Boolean(booking)
}

/** The studio's rule, read from its booking settings (the Welcome offer page saves it there). */
export async function loadIntroOfferEligibility(tx: ConfigReader, studioId: string) {
  const config = await tx.studioAppConfig.findUnique({ where: { studioId }, select: { bookingFlowConfig: true } })
  return getIntroOfferEligibility(config?.bookingFlowConfig)
}

/** Whether this customer may buy the intro offer under the studio's rule. */
export async function isClientIntroEligible(
  tx: Reader,
  input: { studioId: string; clientId: string; rule: IntroOfferEligibility; excludePaymentId?: string | null }
) {
  if (await clientHasBoughtIntroOffer(tx, input)) return false
  if (input.rule === "new_customers_only" && (await clientHasAnyBooking(tx, input))) return false
  return true
}
