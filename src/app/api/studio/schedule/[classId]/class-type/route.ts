import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { changeScheduledClassType, ClassTypeChangeError } from "@/lib/class-type-change"

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ classId: string }> }) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const body = await request.json().catch(() => null)
  if (
    typeof body?.classTypeId !== "string" || !body.classTypeId.trim() ||
    (body.scope !== "single" && body.scope !== "future")
  ) {
    return NextResponse.json({ error: "Choose a class type and which classes to update" }, { status: 400 })
  }
  try {
    const { classId } = await params
    const result = await changeScheduledClassType(db, {
      studioId: session.user.studioId,
      classId,
      classTypeId: body.classTypeId,
      scope: body.scope,
    })
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof ClassTypeChangeError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("Failed to change class type:", error)
    return NextResponse.json({ error: "Could not change the class type. Please try again." }, { status: 500 })
  }
}
