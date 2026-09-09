import { Prisma, type PrismaClient } from "@prisma/client"
import { PRISMA_TRANSACTION_OPTIONS } from "./db-runtime-config"

export class ClassTypeChangeError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message)
  }
}

export async function changeScheduledClassType(
  db: PrismaClient,
  input: { studioId: string; classId: string; classTypeId: string; scope: "single" | "future" }
) {
  return db.$transaction(async (tx) => {
    const selected = await tx.classSession.findFirst({
      where: { id: input.classId, studioId: input.studioId },
    })
    if (!selected) throw new ClassTypeChangeError("Class not found", 404)
    if (input.scope === "future" && !selected.recurringGroupId) {
      throw new ClassTypeChangeError("This class is not part of a recurring series", 400)
    }

    // Use the same session locks as booking and cancellation, in a stable order.
    // Recheck eligibility after locking so a cancelled or started class is not changed.
    const candidates = await tx.classSession.findMany({
      where: {
        studioId: input.studioId,
        ...(input.scope === "future"
          ? { recurringGroupId: selected.recurringGroupId, startTime: { gt: new Date() } }
          : { id: selected.id }),
      },
      select: { id: true },
    })
    if (!candidates.length) throw new ClassTypeChangeError("There are no upcoming classes to change", 409)
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM "ClassSession"
      WHERE "studioId" = ${input.studioId} AND id IN (${Prisma.join(candidates.map(({ id }) => id))})
      ORDER BY id FOR UPDATE
    `)
    const classType = await tx.classType.findFirst({
      where: { id: input.classTypeId, studioId: input.studioId, isActive: true },
      select: { id: true, name: true },
    })
    if (!classType) throw new ClassTypeChangeError("Choose an active class type from this studio", 400)

    const result = await tx.classSession.updateMany({
      where: {
        studioId: input.studioId,
        id: { in: candidates.map(({ id }) => id) },
        ...(input.scope === "future"
          ? { recurringGroupId: selected.recurringGroupId, startTime: { gt: new Date() } }
          : {}),
        OR: [
          { notes: null },
          { NOT: { notes: { contains: "Class cancelled by studio" } } },
        ],
      },
      // Changing the type never cancels, recreates, charges or moves bookings.
      data: { classTypeId: classType.id },
    })
    if (!result.count) throw new ClassTypeChangeError("There are no eligible classes to change", 409)
    return { updated: result.count, classType }
  }, PRISMA_TRANSACTION_OPTIONS)
}
