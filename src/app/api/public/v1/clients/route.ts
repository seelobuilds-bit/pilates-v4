import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parsePublicApiLimit, requirePublicApiAuth, withPublicApiHeaders } from "@/lib/public-api"
import { getClientCreditSummaries } from "@/lib/location-scoped-credits"

export async function GET(request: NextRequest) {
  const { auth, response } = await requirePublicApiAuth(request, "clients.read")
  if (response || !auth) return withPublicApiHeaders(response!)

  const limit = parsePublicApiLimit(request.nextUrl.searchParams.get("limit"))
  const search = String(request.nextUrl.searchParams.get("search") || "").trim()

  const [clients, studio] = await Promise.all([
    db.client.findMany({
      where: {
        studioId: auth.studioId,
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: "insensitive" } },
                { lastName: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        isActive: true,
        credits: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    db.studio.findUnique({
      where: { id: auth.studioId },
      select: { locationScopedCreditsEnabled: true },
    }),
  ])
  const creditSummaries = studio
    ? await getClientCreditSummaries(db, {
        studio,
        studioId: auth.studioId,
        clientIds: clients.map((client) => client.id),
      })
    : new Map<string, { total: number }>()
  const visibleClients = clients.map((client) => ({
    ...client,
    credits: creditSummaries.get(client.id)?.total ?? client.credits,
  }))

  return withPublicApiHeaders(
    NextResponse.json({
      data: visibleClients,
      meta: { limit, search: search || null },
    })
  )
}
