import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

type ClientCountsRow = { total: bigint; withEmail: bigint; withPhone: bigint; active: bigint }

// The marketing pages only show how many clients there are (with an email address, with a phone
// number, still active). Counting in the database answers that without sending every client record
// to the browser. Counted live on every request, the same clients the full client list returns.
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const [row] = await db.$queryRaw<ClientCountsRow[]>(Prisma.sql`
      SELECT COUNT(*) AS "total",
             COUNT(*) FILTER (WHERE c."email" <> '') AS "withEmail",
             COUNT(*) FILTER (WHERE c."phone" IS NOT NULL AND c."phone" <> '') AS "withPhone",
             COUNT(*) FILTER (WHERE c."isActive") AS "active"
      FROM "Client" c
      WHERE c."studioId" = ${session.user.studioId}
    `)

    return NextResponse.json(
      {
        total: Number(row?.total ?? 0),
        withEmail: Number(row?.withEmail ?? 0),
        withPhone: Number(row?.withPhone ?? 0),
        active: Number(row?.active ?? 0),
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    )
  } catch (error) {
    console.error("Error counting clients:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
