import type { Prisma } from "@prisma/client"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"

// Studio settings for booking against the NEXT membership period ("next-period
// credits"): whether it is offered at all, and how long held bookings are kept
// for after the renewal payment fails.

export const NEXT_PERIOD_FAILED_PAYMENT_GRACE_MAX_DAYS = 30

export type NextPeriodMembershipCreditSettings = {
  enabled: boolean
  failedPaymentGraceDays: number
}

export function getNextPeriodMembershipCreditSettings(bookingFlowConfig: unknown): NextPeriodMembershipCreditSettings {
  return parseStudioBookingFlowConfig(bookingFlowConfig).normal.nextPeriodMembershipCredits
}

export async function loadNextPeriodMembershipCreditSettings(
  tx: Pick<Prisma.TransactionClient, "studioAppConfig">,
  studioId: string
) {
  const config = await tx.studioAppConfig.findUnique({
    where: { studioId },
    select: { bookingFlowConfig: true },
  })
  return getNextPeriodMembershipCreditSettings(config?.bookingFlowConfig)
}

// When the renewal payment has failed for good, held bookings that start before
// this moment are left in place (the member attends them), and only later ones
// are released. Null means release everything, which is the default.
export function resolveFailedPaymentGraceCutoff(input: { failedAt: Date | null | undefined; graceDays: number }) {
  const days = Math.max(0, Math.min(NEXT_PERIOD_FAILED_PAYMENT_GRACE_MAX_DAYS, Math.floor(Number(input.graceDays) || 0)))
  if (days <= 0 || !input.failedAt || Number.isNaN(input.failedAt.getTime())) return null
  return new Date(input.failedAt.getTime() + days * 24 * 60 * 60 * 1000)
}
