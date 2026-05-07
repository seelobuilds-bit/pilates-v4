import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildClientNoteAuthor, normalizeClientNoteContent } from "@/lib/client-notes"
import { getSession } from "@/lib/session"

async function verifyTeacherClientAccess(teacherId: string, clientId: string) {
  const booking = await db.booking.findFirst({
    where: {
      clientId,
      classSession: {
        teacherId,
      },
    },
    select: {
      client: {
        select: {
          id: true,
          studioId: true,
          staffNotes: true,
        },
      },
    },
  })

  return booking?.client ?? null
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const client = await verifyTeacherClientAccess(session.user.teacherId, clientId)

    if (!client) {
      return NextResponse.json(
        { error: "You can only access notes for clients who have booked your classes" },
        { status: 403 }
      )
    }

    const notes = await db.clientNote.findMany({
      where: {
        clientId,
        studioId: client.studioId,
      },
      orderBy: { createdAt: "desc" },
    })

    return NextResponse.json({
      notes: notes.map((note) => ({
        ...note,
        canEdit: note.authorUserId === session.user.id,
      })),
      legacyStaffNotes: client.staffNotes,
    })
  } catch (error) {
    console.error("Failed to fetch teacher client notes:", error)
    return NextResponse.json({ error: "Failed to fetch client notes" }, { status: 500 })
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params
    const content = normalizeClientNoteContent((await request.json())?.content)

    if (!content) {
      return NextResponse.json({ error: "Note content is required" }, { status: 400 })
    }

    const client = await verifyTeacherClientAccess(session.user.teacherId, clientId)

    if (!client) {
      return NextResponse.json(
        { error: "You can only access notes for clients who have booked your classes" },
        { status: 403 }
      )
    }

    const author = buildClientNoteAuthor(session)
    const note = await db.clientNote.create({
      data: {
        studioId: client.studioId,
        clientId,
        content,
        authorUserId: author.userId,
        authorName: author.name,
        authorRole: author.role,
      },
    })

    return NextResponse.json({ ...note, canEdit: true }, { status: 201 })
  } catch (error) {
    console.error("Failed to create teacher client note:", error)
    return NextResponse.json({ error: "Failed to create client note" }, { status: 500 })
  }
}
