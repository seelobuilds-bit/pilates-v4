import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const search = String(request.nextUrl.searchParams.get("search") || "").trim()
  if (search.length < 2) {
    return NextResponse.json({ clients: [] })
  }

  try {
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
        password: true,
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 12,
    })

    return NextResponse.json({
      clients: clients.map(({ password, ...client }) => ({
        ...client,
        hasPassword: Boolean(password),
      })),
    })
  } catch (error) {
    console.error("Failed to search studio clients:", error)
    return NextResponse.json({ error: "Failed to search clients" }, { status: 500 })
  }
}
