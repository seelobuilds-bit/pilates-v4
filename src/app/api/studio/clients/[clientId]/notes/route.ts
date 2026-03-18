import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { buildClientNoteAuthor, normalizeClientNoteContent } from "@/lib/client-notes"
import { getSession } from "@/lib/session"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  try {
    const { clientId } = await params

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: auth.studioId,
      },
      select: { id: true, staffNotes: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const notes = await db.clientNote.findMany({
      where: {
        clientId,
        studioId: auth.studioId,
      },
      orderBy: { createdAt: "desc" },
    })

    return NextResponse.json({
      notes,
      legacyStaffNotes: client.staffNotes,
    })
  } catch (error) {
    console.error("Failed to fetch client notes:", error)
    return NextResponse.json({ error: "Failed to fetch client notes" }, { status: 500 })
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  const session = await getSession()

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const body = await request.json()
    const content = normalizeClientNoteContent(body?.content)

    if (!content) {
      return NextResponse.json({ error: "Note content is required" }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: auth.studioId,
      },
      select: { id: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const author = buildClientNoteAuthor(session)

    const note = await db.clientNote.create({
      data: {
        studioId: auth.studioId,
        clientId,
        content,
        authorUserId: author.userId,
        authorName: author.name,
        authorRole: author.role,
      },
    })

    return NextResponse.json(note, { status: 201 })
  } catch (error) {
    console.error("Failed to create client note:", error)
    return NextResponse.json({ error: "Failed to create client note" }, { status: 500 })
  }
}
