import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { getInstructorMessagingScope } from "@/lib/teacher-client-access"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

// "New message" in the apps: find a customer to start (or reopen) their conversation with.
// Owners search every customer of their studio. Instructors search what the studio's
// "Who instructors can message" choice allows. Never another studio's customers.
const RESULT_LIMIT = 20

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
    const studio = auth.studio
    const moduleAccess = await getStudioModuleAccess(studio.id)

    if (!moduleAccess.inboxEnabled) {
      return NextResponse.json({ error: "Inbox is not available" }, { status: 404 })
    }

    if (decoded.role !== "OWNER" && decoded.role !== "TEACHER") {
      return NextResponse.json({ error: "Access denied" }, { status: 403 })
    }

    const search = String(request.nextUrl.searchParams.get("search") || "").trim().slice(0, 80)
    if (search.length < 2) {
      return NextResponse.json({ clients: [] })
    }

    const where: Prisma.ClientWhereInput = {
      studioId: studio.id,
      isGuest: false,
      OR: [
        { firstName: { contains: search, mode: "insensitive" } },
        { lastName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
      ],
    }

    if (decoded.role === "TEACHER") {
      if (!decoded.teacherId) {
        return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
      }
      if (!moduleAccess.teacherInboxEnabled) {
        return NextResponse.json({ error: "Access denied" }, { status: 403 })
      }
      if ((await getInstructorMessagingScope(studio.id)) === "bookedClients") {
        where.bookings = { some: { studioId: studio.id, classSession: { studioId: studio.id, teacherId: decoded.teacherId } } }
      }
    }

    const clients = await db.client.findMany({
      where,
      select: { id: true, firstName: true, lastName: true, email: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: RESULT_LIMIT,
    })

    return NextResponse.json({
      clients: clients.map((client) => ({
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        name: `${client.firstName} ${client.lastName}`.trim(),
        email: client.email,
      })),
    })
  } catch (error) {
    console.error("Mobile inbox client search error:", error)
    return NextResponse.json({ error: "Failed to search clients" }, { status: 500 })
  }
}
