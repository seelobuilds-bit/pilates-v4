import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { marketingConsentCreateData } from "@/lib/marketing/consent"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

function buildSearchWhere(search: string, includeContactFields: boolean) {
  const normalized = search.trim()
  if (!normalized) {
    return undefined
  }

  const textFields: Array<Record<string, { contains: string; mode: "insensitive" }>> = [
    { firstName: { contains: normalized, mode: "insensitive" as const } },
    { lastName: { contains: normalized, mode: "insensitive" as const } },
  ]

  if (includeContactFields) {
    textFields.push(
      { email: { contains: normalized, mode: "insensitive" as const } },
      { phone: { contains: normalized, mode: "insensitive" as const } }
    )
  }

  return {
    OR: textFields,
  }
}

function parseStatusFilter(value: string | null) {
  const normalized = String(value || "all").trim().toLowerCase()
  if (normalized === "active") return true
  if (normalized === "inactive") return false
  return undefined
}

function parseClientSort(value: string | null) {
  const normalized = String(value || "recent").trim().toLowerCase()
  if (normalized === "name") return "name"
  if (normalized === "newest") return "newest"
  return "recent"
}

function parseLimit(value: string | null) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 5000
  return Math.min(Math.max(Math.trunc(parsed), 1), 10000)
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
    const status = parseStatusFilter(request.nextUrl.searchParams.get("status"))
    const sort = parseClientSort(request.nextUrl.searchParams.get("sort"))
    const limit = parseLimit(request.nextUrl.searchParams.get("limit"))
    const statusWhere = status === undefined ? {} : { isActive: status }

    if (decoded.role === "OWNER") {
      const searchWhere = buildSearchWhere(search, true)
      const where = {
        studioId: studio.id,
        ...statusWhere,
        ...(searchWhere || {}),
      }

      const [clients, totalClients, activeClients, inactiveClients, filteredTotal] = await Promise.all([
        db.client.findMany({
          where,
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
          orderBy:
            sort === "name"
              ? [{ firstName: "asc" }, { lastName: "asc" }]
              : sort === "newest"
                ? { createdAt: "desc" }
                : [
                    {
                      bookings: {
                        _count: "desc",
                      },
                    },
                    { createdAt: "desc" },
                  ],
          take: limit,
        }),
        db.client.count({ where: { studioId: studio.id } }),
        db.client.count({ where: { studioId: studio.id, isActive: true } }),
        db.client.count({ where: { studioId: studio.id, isActive: false } }),
        db.client.count({ where }),
      ])

      const mappedClients = clients.map((client) => ({
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: client.email,
        phone: client.phone,
        isActive: client.isActive,
        totalBookings: client._count.bookings,
        lastBookingAt: client.bookings[0]?.createdAt?.toISOString() || null,
        createdAt: client.createdAt.toISOString(),
      }))

      if (sort === "recent") {
        mappedClients.sort((a, b) => {
          if (a.lastBookingAt && b.lastBookingAt) {
            return new Date(b.lastBookingAt).getTime() - new Date(a.lastBookingAt).getTime()
          }
          if (a.lastBookingAt) return -1
          if (b.lastBookingAt) return 1
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        })
      }

      return NextResponse.json({
        role: "OWNER",
        studio: studioSummary,
        filters: {
          search,
          status: request.nextUrl.searchParams.get("status") || "all",
          sort,
          limit,
        },
        totals: {
          total: totalClients,
          active: activeClients,
          inactive: inactiveClients,
          filtered: filteredTotal,
          returned: mappedClients.length,
        },
        clients: mappedClients,
      })
    }

    if (!decoded.teacherId) {
      return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
    }

    const moduleAccess = await getStudioModuleAccess(studio.id)
    const searchWhere = buildSearchWhere(search, moduleAccess.teacherInboxEnabled)
    const teacherBookings = await db.booking.findMany({
      where: {
        studioId: studio.id,
        classSession: {
          teacherId: decoded.teacherId,
        },
        ...(searchWhere
          ? {
              client: {
                ...searchWhere,
                ...statusWhere,
              },
            }
          : status === undefined
            ? {}
            : {
                client: {
                  isActive: status,
                },
              }),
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
      take: 5000,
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
          phone: moduleAccess.teacherInboxEnabled ? booking.client.phone : null,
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
      if (sort === "name") {
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
      }
      if (sort === "newest") {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      }
      if (a.lastBookingAt && b.lastBookingAt) {
        return new Date(b.lastBookingAt).getTime() - new Date(a.lastBookingAt).getTime()
      }
      if (a.lastBookingAt) return -1
      if (b.lastBookingAt) return 1
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
    })

    const activeClients = clients.filter((client) => client.isActive).length
    const inactiveClients = clients.length - activeClients

    return NextResponse.json({
      role: "TEACHER",
      studio: studioSummary,
      teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
      filters: {
        search,
        status: request.nextUrl.searchParams.get("status") || "all",
        sort,
        limit,
      },
      totals: {
        total: clients.length,
        active: activeClients,
        inactive: inactiveClients,
        filtered: clients.length,
        returned: clients.slice(0, limit).length,
      },
      clients: clients.slice(0, limit),
    })
  } catch (error) {
    console.error("Mobile clients error:", error)
    return NextResponse.json({ error: "Failed to load clients" }, { status: 500 })
  }
}

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

export async function POST(request: NextRequest) {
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

    const body = await request.json().catch(() => ({}))
    const firstName = cleanText(body.firstName)
    const lastName = cleanText(body.lastName)
    const email = cleanText(body.email).toLowerCase()
    const phone = cleanText(body.phone)
    const credits = Number(body.credits)

    if (!firstName || !lastName || !email.includes("@")) {
      return NextResponse.json({ error: "First name, last name, and email are required" }, { status: 400 })
    }

    const existingClient = await db.client.findUnique({
      where: {
        email_studioId: {
          email,
          studioId: auth.studio.id,
        },
      },
      select: { id: true },
    })

    if (existingClient) {
      return NextResponse.json({ error: "Client with this email already exists" }, { status: 400 })
    }

    const tempPassword = await bcrypt.hash("client123", 10)
    const client = await db.client.create({
      data: {
        email,
        firstName,
        lastName,
        phone: phone || null,
        credits: Number.isFinite(credits) && credits > 0 ? Math.trunc(credits) : 0,
        password: tempPassword,
        isActive: true,
        studioId: auth.studio.id,
        ...marketingConsentCreateData({
          emailOptIn: Boolean(body.marketingEmailOptIn),
          smsOptIn: Boolean(body.marketingSmsOptIn),
          phone: phone || null,
          source: "OWNER",
        }),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        isActive: true,
        createdAt: true,
      },
    })

    return NextResponse.json({
      success: true,
      role: decoded.role,
      studio: toMobileStudioSummary(auth.studio),
      client: {
        ...client,
        totalBookings: 0,
        lastBookingAt: null,
        createdAt: client.createdAt.toISOString(),
      },
    })
  } catch (error) {
    console.error("Mobile client create error:", error)
    return NextResponse.json({ error: "Failed to create client" }, { status: 500 })
  }
}
