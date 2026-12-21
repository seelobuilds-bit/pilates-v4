import { db } from "./db"
import { expireClientCreditGrantNow } from "./location-scoped-credits"
import { findFinishedUnlimitedPasses } from "./one-class-a-day-credits"

/**
 * Nightly (/api/cron/unlimited-passes): unlimited passes ("unlimited for 14 days") whose days are
 * over, counted from the member's first class, lose the credits they have left, the same way any
 * credit expires. A pass with no class booked yet hasn't started, so it is left alone. The rules
 * are in one-class-a-day-credits.ts.
 */
/**
 * Nightly, before the unlimited passes: every pass whose own end date has passed loses the credits
 * it has left. Booking already refuses those credits from the end date on; until this ran, the
 * studio's screens kept counting them until something else tidied up (Niamh Doherty, Dec 2026: a
 * pass that ended 2 Dec still showed 4 credits until 9 Dec). The history line says when the pass
 * really ended (client-activity-stream.ts).
 */
export async function expireEndedPasses(now = new Date(), limit = 2000) {
  const due = await db.clientCreditGrant.findMany({
    where: { status: "ACTIVE", remainingCredits: { gt: 0 }, expiresAt: { lte: now } },
    select: { id: true, studioId: true },
    orderBy: { expiresAt: "asc" },
    take: limit,
  })
  const studios = new Map<string, { locationScopedCreditsEnabled: boolean } | null>()
  let expiredPasses = 0
  let expiredCredits = 0
  let failed = 0
  for (const pass of due) {
    if (!studios.has(pass.studioId)) {
      studios.set(
        pass.studioId,
        await db.studio.findUnique({ where: { id: pass.studioId }, select: { locationScopedCreditsEnabled: true } })
      )
    }
    const studio = studios.get(pass.studioId)
    if (!studio) continue
    const credits = await db.$transaction(
      async (tx) => {
        // Lock the pass, then check again that it is still due (a booking may have tidied it).
        await tx.$queryRaw`SELECT id FROM "ClientCreditGrant" WHERE id = ${pass.id} FOR UPDATE`
        const still = await tx.clientCreditGrant.findFirst({
          where: { id: pass.id, status: "ACTIVE", remainingCredits: { gt: 0 }, expiresAt: { lte: now } },
          select: { expiresAt: true },
        })
        if (!still?.expiresAt) return 0
        const result = await expireClientCreditGrantNow(tx, {
          studio,
          studioId: pass.studioId,
          grantId: pass.id,
          metadata: { rule: "pass_end_date", endedAt: still.expiresAt.toISOString() },
        })
        return result.expired
      },
      { maxWait: 10_000, timeout: 30_000 }
    ).catch((error) => {
      failed += 1
      console.error(`Pass ${pass.id} could not be expired:`, error)
      return 0
    })
    if (credits > 0) {
      expiredPasses += 1
      expiredCredits += credits
    }
  }
  return { checked: due.length, expiredPasses, expiredCredits, failed }
}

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
