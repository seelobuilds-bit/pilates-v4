import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { teacherVisibleClientPhone } from "@/lib/teacher-client-contact"

function buildSearchWhere(search: string, includeEmail: boolean, includePhone = includeEmail) {
  const normalized = search.trim()
  if (!normalized) {
    return undefined
  }

  const textFields: Array<Record<string, { contains: string; mode: "insensitive" }>> = [
    { firstName: { contains: normalized, mode: "insensitive" as const } },
    { lastName: { contains: normalized, mode: "insensitive" as const } },
  ]

  if (includeEmail) {
    textFields.push({ email: { contains: normalized, mode: "insensitive" as const } })
  }
  if (includePhone) {
    textFields.push({ phone: { contains: normalized, mode: "insensitive" as const } })
  }

  return {
    OR: textFields,
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (decoded.role === "CLIENT") {
      return NextResponse.json({ error: "Clients are only available for studio and teacher accounts" }, { status: 403 })
    }

    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)

    const search = String(request.nextUrl.searchParams.get("search") || "")

    if (decoded.role === "OWNER") {
      const searchWhere = buildSearchWhere(search, true)
      const clients = await db.client.findMany({
        where: {
          studioId: studio.id,
          ...(searchWhere || {}),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          isActive: true,
          createdAt: true,
          _count: {
            select: {
              bookings: true,
            },
          },
          bookings: {
            select: {
              createdAt: true,
            },
            orderBy: {
              createdAt: "desc",
            },
            take: 1,
          },
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 250,
      })

      return NextResponse.json({
        role: "OWNER",
        studio: studioSummary,
        clients: clients.map((client) => ({
          id: client.id,
          firstName: client.firstName,
          lastName: client.lastName,
          email: client.email,
          phone: client.phone,
          isActive: client.isActive,
          totalBookings: client._count.bookings,
          lastBookingAt: client.bookings[0]?.createdAt?.toISOString() || null,
          createdAt: client.createdAt.toISOString(),
        })),
      })
    }

    if (!decoded.teacherId) {
      return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
    }

    const moduleAccess = await getStudioModuleAccess(studio.id)
    // Teachers only ever list clients booked into their own classes, so they can search by phone too.
    const searchWhere = buildSearchWhere(search, moduleAccess.teacherInboxEnabled, true)
    const teacherBookings = await db.booking.findMany({
      where: {
        studioId: studio.id,
        classSession: {
          teacherId: decoded.teacherId,
        },
        ...(searchWhere
          ? {
              client: searchWhere,
            }
          : {}),
      },
      select: {
        clientId: true,
        createdAt: true,
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            isActive: true,
            createdAt: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 1200,
    })

    const byClient = new Map<
      string,
      {
        id: string
        firstName: string
        lastName: string
        email: string | null
        phone: string | null
        isActive: boolean
        totalBookings: number
        lastBookingAt: string | null
        createdAt: string
      }
    >()

    for (const booking of teacherBookings) {
      const existing = byClient.get(booking.clientId)
      if (!existing) {
        byClient.set(booking.clientId, {
          id: booking.client.id,
          firstName: booking.client.firstName,
          lastName: booking.client.lastName,
          email: moduleAccess.teacherInboxEnabled ? booking.client.email : null,
          phone: teacherVisibleClientPhone(booking.client.phone, {
            teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
            bookedWithTeacher: true,
          }),
          isActive: booking.client.isActive,
          totalBookings: 1,
          lastBookingAt: booking.createdAt.toISOString(),
          createdAt: booking.client.createdAt.toISOString(),
        })
        continue
      }

      existing.totalBookings += 1
      if (!existing.lastBookingAt || booking.createdAt.getTime() > new Date(existing.lastBookingAt).getTime()) {
        existing.lastBookingAt = booking.createdAt.toISOString()
      }
    }

    const clients = Array.from(byClient.values()).sort((a, b) => {
      if (a.lastBookingAt && b.lastBookingAt) {
        return new Date(b.lastBookingAt).getTime() - new Date(a.lastBookingAt).getTime()
      }
      if (a.lastBookingAt) return -1
      if (b.lastBookingAt) return 1
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
    })

    return NextResponse.json({
      role: "TEACHER",
      studio: studioSummary,
      teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
      clients: clients.slice(0, 250),
    })
  } catch (error) {
    console.error("Mobile clients error:", error)
    return NextResponse.json({ error: "Failed to load clients" }, { status: 500 })
  }
}
