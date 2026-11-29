import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { isDemoStudioId } from "@/lib/demo-studio"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { normalizeBookingPhotoUrl } from "@/lib/booking-photos"

// Saves (or removes) the photo of one class type or one studio location, shown on the booking
// pages while the studio's own look (`booking.studioBranding`) is on. The file itself is uploaded
// first through /api/upload (the studio's normal storage); this only stores its web address.

export async function PUT(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (await isDemoStudioId(auth.studioId)) {
    return NextResponse.json({ error: "The demo studio can't change photos." }, { status: 403 })
  }
  if (!(await isStudioFeatureOn(auth.studioId, "booking.studioBranding"))) {
    return NextResponse.json({ error: "Photos on your booking pages aren't switched on yet. Ask CURRENT to turn them on." }, { status: 409 })
  }

  const body = await request.json().catch(() => null)
  const kind = body?.kind
  const id = typeof body?.id === "string" ? body.id : ""
  const photo = normalizeBookingPhotoUrl(body?.imageUrl)
  if ((kind !== "classType" && kind !== "location") || !id) {
    return NextResponse.json({ error: "Missing class or location." }, { status: 400 })
  }
  if (!photo.ok) {
    return NextResponse.json({ error: "That photo link doesn't look right." }, { status: 400 })
  }

  const where = { id, studioId: auth.studioId }
  const result =
    kind === "classType"
      ? await db.classType.updateMany({ where, data: { imageUrl: photo.value } })
      : await db.location.updateMany({ where, data: { imageUrl: photo.value } })
  if (result.count === 0) {
    return NextResponse.json({ error: kind === "classType" ? "Class not found." : "Location not found." }, { status: 404 })
  }
  return NextResponse.json({ imageUrl: photo.value })
}
