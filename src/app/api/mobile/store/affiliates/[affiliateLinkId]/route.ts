import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

async function resolveAffiliateContext(request: NextRequest, affiliateLinkId: string) {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) {
    if (auth.reason === "missing_token") {
      return { error: NextResponse.json({ error: "Missing bearer token" }, { status: 401 }) }
    }
    if (auth.reason === "invalid_token") {
      return { error: NextResponse.json({ error: "Invalid token" }, { status: 401 }) }
    }
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 401 }) }
  }

  if (!["OWNER", "TEACHER"].includes(auth.decoded.role)) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 403 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(auth.studio.id, "storeEnabled", "Store")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const link = await db.studioStoreAffiliateLink.findFirst({
    where: {
      id: affiliateLinkId,
      store: {
        studioId: auth.studio.id,
      },
      ...(auth.decoded.role === "TEACHER" && auth.decoded.teacherId ? { teacherId: auth.decoded.teacherId } : {}),
    },
  })

  if (!link) {
    return { error: NextResponse.json({ error: "Affiliate link not found" }, { status: 404 }) }
  }

  return {
    auth,
    link,
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ affiliateLinkId: string }> }
) {
  const { affiliateLinkId } = await params
  const context = await resolveAffiliateContext(request, affiliateLinkId)
  if ("error" in context) {
    return context.error
  }

  try {
    const body = await request.json()
    const updated = await db.studioStoreAffiliateLink.update({
      where: { id: context.link.id },
      data: {
        ...(body.title !== undefined ? { title: String(body.title || "").trim() || null } : {}),
        ...(body.destinationUrl !== undefined ? { destinationUrl: String(body.destinationUrl || "").trim() } : {}),
        ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
      },
    })

    return NextResponse.json({ link: updated })
  } catch (error) {
    console.error("Failed to update mobile affiliate link:", error)
    return NextResponse.json({ error: "Failed to update affiliate link" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ affiliateLinkId: string }> }
) {
  const { affiliateLinkId } = await params
  const context = await resolveAffiliateContext(request, affiliateLinkId)
  if ("error" in context) {
    return context.error
  }

  await db.studioStoreAffiliateLink.delete({
    where: { id: context.link.id },
  })

  return NextResponse.json({ success: true })
}
