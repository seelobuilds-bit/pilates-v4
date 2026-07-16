import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { resyncClientBirthdayAutomationJobs } from "@/lib/automation-jobs"
import { marketingConsentUpdateData } from "@/lib/marketing/consent"
import { privateJson } from "@/lib/private-api-response"

function parseOptionalBirthday(value: unknown, fallback: Date | null) {
  if (value === undefined) return fallback
  if (value === null || value === "") return null
  const parsed = new Date(String(value))
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    const studio = await db.studio.findUnique({
      where: { subdomain }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    if (decoded.studioId !== studio.id) {
      return privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      )
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId }
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const body = await request.json()
    const { firstName, lastName, phone, birthday } = body
    const nextPhone = phone !== undefined ? String(phone).trim() || null : client.phone

    const updatedClient = await db.client.update({
      where: { id: client.id },
      data: {
        ...(firstName && { firstName }),
        ...(lastName && { lastName }),
        ...(phone !== undefined && { phone: nextPhone }),
        ...(birthday !== undefined && { birthday: parseOptionalBirthday(birthday, client.birthday) }),
        ...marketingConsentUpdateData({
          body,
          current: client,
          phone: nextPhone,
          source: "CLIENT_PROFILE",
        }),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        marketingEmailOptIn: true,
        marketingSmsOptIn: true,
        birthday: true,
      }
    })

    if (birthday !== undefined) {
      void resyncClientBirthdayAutomationJobs(studio.id, client.id).catch((automationError) => {
        console.error("Failed to resync birthday automations:", automationError)
      })
    }

    return privateJson(updatedClient)
  } catch (error) {
    console.error("Failed to update profile:", error)
    return NextResponse.json({ error: "Failed to update profile" }, { status: 500 })
  }
}
