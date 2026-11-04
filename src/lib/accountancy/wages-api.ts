import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ACCOUNTANCY_NO_STORE } from "./access"
import { loadStudioBusinesses } from "./load-businesses"
import { defaultHolidayAccrualPercent } from "./wages"
import { parseWageProfileInput } from "./wages-input"

// Small helpers shared by the /api/studio/accountancy/wages routes.

export function wagesJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: ACCOUNTANCY_NO_STORE })
}

export function wagesError(error: string, status = 400) {
  return wagesJson({ error }, status)
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null)
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null
}

export function isUniqueClash(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

/** Checks a person's details against the studio: its businesses and its own instructors. */
export async function parseProfileForStudio(studioId: string, body: Record<string, unknown>) {
  const { businesses } = await loadStudioBusinesses(studioId)
  const parsed = parseWageProfileInput(body, { currencies: businesses.map((business) => business.currency), defaultAccrual: defaultHolidayAccrualPercent })
  if (!parsed.ok) return parsed
  if (parsed.data.teacherId) {
    const teacher = await db.teacher.findFirst({ where: { id: parsed.data.teacherId, studioId }, select: { id: true } })
    if (!teacher) return { ok: false as const, error: "That instructor isn't in your studio." }
  }
  return parsed
}
