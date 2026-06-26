import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.teacherId || !session.user.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const search = String(request.nextUrl.searchParams.get("search") || "").trim()
  if (search.length < 2) {
    return NextResponse.json({ clients: [] })
  }

  try {
    const moduleAccess = await getStudioModuleAccess(session.user.studioId)
    const clients = await db.client.findMany({
      where: {
        studioId: session.user.studioId,
        isActive: true,
        isGuest: false,
        OR: [
          { firstName: { contains: search, mode: "insensitive" } },
          { lastName: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 12,
    })

    return NextResponse.json({
      clients: clients.map((client) => ({
        ...client,
        email: moduleAccess.teacherInboxEnabled ? client.email : null,
        phone: moduleAccess.teacherInboxEnabled ? client.phone : null,
      })),
    })
  } catch (error) {
    console.error("Failed to search teacher clients:", error)
    return NextResponse.json({ error: "Failed to search clients" }, { status: 500 })
  }
}
