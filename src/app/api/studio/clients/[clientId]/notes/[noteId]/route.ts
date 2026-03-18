import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { buildClientNoteAuthor, normalizeClientNoteContent } from "@/lib/client-notes"
import { getSession } from "@/lib/session"

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string; noteId: string }> }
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
    const { clientId, noteId } = await params
    const body = await request.json()
    const content = normalizeClientNoteContent(body?.content)

    if (!content) {
      return NextResponse.json({ error: "Note content is required" }, { status: 400 })
    }

    const existingNote = await db.clientNote.findFirst({
      where: {
        id: noteId,
        clientId,
        studioId: auth.studioId,
      },
      select: { id: true },
    })

    if (!existingNote) {
      return NextResponse.json({ error: "Note not found" }, { status: 404 })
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

    return NextResponse.json(note)
  } catch (error) {
    console.error("Failed to update client note:", error)
    return NextResponse.json({ error: "Failed to update client note" }, { status: 500 })
  }
}
