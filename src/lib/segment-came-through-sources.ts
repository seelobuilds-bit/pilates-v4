import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import type { CameThroughSource } from "@/lib/segment-came-through"

// Who came through which link, for "Came through a link" group rules. Only read for groups that use
// the rule. The refer-a-friend and QR code tables arrive with their own SQL files
// (add_refer_a_friend.sql, add_qr_codes.sql); until then nobody came through them.

export type CameThroughLookup = Map<string, Set<CameThroughSource>>

function isMissingTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

async function orNothing<T>(load: Promise<T[]>): Promise<T[]> {
  try {
    return await load
  } catch (error) {
    if (isMissingTable(error)) return []
    throw error
  }
}

export async function loadCameThroughSources(studioId: string, clientIds?: string[]): Promise<CameThroughLookup> {
  const onlyThese = clientIds && clientIds.length > 0 ? { in: clientIds } : undefined
  const [friends, affiliates, qrCodes] = await Promise.all([
    // A friend who made their account through a member's /r/ link (one referral per customer).
    orNothing(
      db.clientReferral.findMany({
        where: { studioId, ...(onlyThese ? { referredClientId: onlyThese } : {}) },
        select: { referredClientId: true },
      })
    ),
    // Joined one of this studio's online courses through a teacher's affiliate link.
    orNothing(
      db.vaultEnrollment.findMany({
        where: {
          affiliateLinkId: { not: null },
          clientId: onlyThese ?? { not: null },
          course: { studioId },
        },
        select: { clientId: true },
        distinct: ["clientId"],
      })
    ),
    // Made their account after scanning one of the studio's QR codes.
    orNothing(
      db.qrCodeSignup.findMany({
        where: { studioId, ...(onlyThese ? { clientId: onlyThese } : {}) },
        select: { clientId: true },
      })
    ),
  ])

  const lookup: CameThroughLookup = new Map()
  const add = (clientId: string | null, source: CameThroughSource) => {
    if (!clientId) return
    const set = lookup.get(clientId) || new Set<CameThroughSource>()
    set.add(source)
    lookup.set(clientId, set)
  }
  for (const row of friends) add(row.referredClientId, "friend")
  for (const row of affiliates) add(row.clientId, "affiliate")
  for (const row of qrCodes) add(row.clientId, "qr_code")
  return lookup
}
