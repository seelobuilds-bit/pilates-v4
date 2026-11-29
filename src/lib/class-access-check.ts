import type { Prisma } from "@prisma/client"
import { classAccessRulesFromConfig, newCustomersOnlyMessage } from "./class-access-rules"

type Reader = Pick<Prisma.TransactionClient, "booking">

export type ClassForAccessCheck = {
  classSessionId: string
  classType: { name?: string | null; bookingFlowConfig?: unknown }
}

/**
 * The "new customers only" switch for one checkout. Returns the message to show, or null when the
 * booking may go ahead. A customer is new until they hold a booking that isn't cancelled; places in
 * the classes being booked right now don't count, so a new customer can retry a payment, or add a
 * friend to the class they just booked. Asks the database only when one of the classes has the
 * switch on, so a studio that never uses it runs no extra query.
 */
export async function newCustomersOnlyRuleError(
  tx: Reader,
  input: { studioId: string; clientId: string; classes: readonly ClassForAccessCheck[] }
) {
  const restricted = input.classes.filter((entry) => classAccessRulesFromConfig(entry.classType.bookingFlowConfig).newCustomersOnly)
  if (restricted.length === 0) return null
  const earlier = await tx.booking.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      status: { not: "CANCELLED" },
      classSessionId: { notIn: input.classes.map((entry) => entry.classSessionId) },
    },
    select: { id: true },
  })
  return earlier ? newCustomersOnlyMessage(restricted[0].classType.name) : null
}
