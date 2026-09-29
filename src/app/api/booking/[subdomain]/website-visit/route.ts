import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { privateJson } from "@/lib/private-api-response"
import { isWebsiteVisitorKey } from "@/lib/website-analytics/visitor-link"

export const dynamic = "force-dynamic"

/**
 * Links the signed-in customer to the studio-website visitor who opened this booking page (the
 * id arrives in the booking link or from the website around the booking box). Website reports
 * then count the bookings that customer made after visiting. Only a visitor already seen on this
 * studio's own site can be linked, and a visitor that is already linked keeps its first customer.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params

  let visitorKey: unknown = null
  try {
    visitorKey = (await request.json())?.visitorId
  } catch {
    visitorKey = null
  }
  if (!isWebsiteVisitorKey(visitorKey)) {
    return privateJson({ error: "Invalid visitor" }, { status: 400 })
  }

  const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
  if (!studio) return privateJson({ error: "Studio not found" }, { status: 404 })

  const decoded = await verifyClientTokenFromRequest(request, subdomain)
  if (!decoded || decoded.studioId !== studio.id) {
    return privateJson(
      { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
      { status: 401 }
    )
  }

  const client = await db.client.findFirst({
    where: { id: decoded.clientId, studioId: studio.id },
    select: { id: true },
  })
  if (!client) return privateJson({ error: "Client not found" }, { status: 404 })

  const result = await db.websiteVisitor.updateMany({
    where: { studioId: studio.id, visitorId: visitorKey, clientId: null },
    data: { clientId: client.id },
  })
  if (result.count > 0) return privateJson({ linked: true })

  const existing = await db.websiteVisitor.findUnique({
    where: { studioId_visitorId: { studioId: studio.id, visitorId: visitorKey } },
    select: { clientId: true },
  })
  return privateJson({ linked: existing?.clientId === client.id, known: Boolean(existing) })
}
