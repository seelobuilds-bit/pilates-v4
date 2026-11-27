import { db } from "./db"
import { expireClientCreditGrantNow } from "./location-scoped-credits"
import { findFinishedUnlimitedPasses } from "./one-class-a-day-credits"

/**
 * Nightly (/api/cron/unlimited-passes): unlimited passes ("unlimited for 14 days") whose days are
 * over, counted from the member's first class, lose the credits they have left, the same way any
 * credit expires. A pass with no class booked yet hasn't started, so it is left alone. The rules
 * are in one-class-a-day-credits.ts.
 */
export async function expireFinishedUnlimitedPasses(now = new Date()) {
  const finished = await findFinishedUnlimitedPasses(db, now)
  let expiredPasses = 0
  let expiredCredits = 0
  let failed = 0
  for (const pass of finished) {
    // One pass that can't be expired is logged and left for tomorrow; the rest still run.
    const credits = await db.$transaction(
      async (tx) => {
        // Lock the pass, then check again that its days are over.
        await tx.$queryRaw`SELECT id FROM "ClientCreditGrant" WHERE id = ${pass.grantId} FOR UPDATE`
        const still = await findFinishedUnlimitedPasses(tx, now, [pass.grantId])
        if (still.length !== 1) return 0
        const studio = await tx.studio.findUnique({
          where: { id: pass.studioId },
          select: { locationScopedCreditsEnabled: true },
        })
        if (!studio) return 0
        const result = await expireClientCreditGrantNow(tx, {
          studio,
          studioId: pass.studioId,
          grantId: pass.grantId,
          metadata: { rule: "unlimited_pass_days_over", lastDay: still[0].lastDayKey },
        })
        return result.expired
      },
      { maxWait: 10_000, timeout: 30_000 }
    ).catch((error) => {
      failed += 1
      console.error(`Unlimited pass ${pass.grantId} could not be expired:`, error)
      return 0
    })
    if (credits > 0) {
      expiredPasses += 1
      expiredCredits += credits
    }
  }
  return { checked: finished.length, expiredPasses, expiredCredits, failed }
}
