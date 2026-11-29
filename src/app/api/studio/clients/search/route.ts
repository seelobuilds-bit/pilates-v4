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

  // The inbox can message anyone on the studio's list, including archived customers and guests,
  // as it could when it loaded the whole list up front. Booking pickers keep to active members.
  const everyone = request.nextUrl.searchParams.get("include") === "all"
  // "Sarah Lynch": first name then surname.
  const [firstWord, ...restWords] = search.split(/\s+/)
  const surname = restWords.join(" ")

  try {
    const clients = await db.client.findMany({
      where: {
        studioId: session.user.studioId,
        ...(everyone ? {} : { isActive: true, isGuest: false }),
        OR: [
          { firstName: { contains: search, mode: "insensitive" } },
          { lastName: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          ...(surname
            ? [{
                firstName: { contains: firstWord, mode: "insensitive" as const },
                lastName: { contains: surname, mode: "insensitive" as const },
              }]
            : []),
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
