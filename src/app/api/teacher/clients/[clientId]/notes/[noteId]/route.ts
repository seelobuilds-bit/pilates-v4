import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildClientNoteAuthor, normalizeClientNoteContent } from "@/lib/client-notes"
import { getSession } from "@/lib/session"

async function verifyTeacherClientNoteAccess(teacherId: string, userId: string, clientId: string, noteId: string) {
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
        },
      },
    },
  })

  if (!booking?.client) {
    return null
  }

  const note = await db.clientNote.findFirst({
    where: {
      id: noteId,
      clientId,
      studioId: booking.client.studioId,
    },
    select: { id: true, authorUserId: true },
  })

  if (!note) {
    return null
  }

  if (note.authorUserId !== userId) {
    return "forbidden_note_author"
  }

  return booking.client
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string; noteId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId, noteId } = await params
    const content = normalizeClientNoteContent((await request.json())?.content)

    if (!content) {
      return NextResponse.json({ error: "Note content is required" }, { status: 400 })
    }

    const client = await verifyTeacherClientNoteAccess(session.user.teacherId, session.user.id, clientId, noteId)

    if (!client) {
      return NextResponse.json(
        { error: "You can only edit notes for clients who have booked your classes" },
        { status: 403 }
      )
    }

    if (client === "forbidden_note_author") {
      return NextResponse.json(
        { error: "You can only edit notes that you created" },
        { status: 403 }
      )
    }

    const editor = buildClientNoteAuthor(session)
    const note = await db.clientNote.update({
      where: { id: noteId },
      data: {
        content,
        editedAt: new Date(),
        editedByUserId: editor.userId,
        editedByName: editor.name,
      },
    })

    return NextResponse.json({ ...note, canEdit: true })
  } catch (error) {
    console.error("Failed to update teacher client note:", error)
    return NextResponse.json({ error: "Failed to update client note" }, { status: 500 })
  }
}
