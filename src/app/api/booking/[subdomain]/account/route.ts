import { cookies } from "next/headers"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  ClientAccountDeletionError,
  deleteClientAccount,
} from "@/lib/client-account-deletion"
import { privateJson } from "@/lib/private-api-response"

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params

  try {
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return privateJson({ error: "Client session required" }, { status: 401 })
    }

    const result = await deleteClientAccount({
      studioId: studio.id,
      clientId: decoded.clientId,
    })

    const cookieStore = await cookies()
    cookieStore.delete(`client_token_${subdomain}`)
    return privateJson(result)
  } catch (error) {
    if (error instanceof ClientAccountDeletionError) {
      const status = error.code === "CLIENT_NOT_FOUND" ? 401 : 409
      return privateJson({ error: error.message, code: error.code }, { status })
    }
    console.error("Web account deletion failed:", error)
    return NextResponse.json(
      { error: "Account deletion could not be completed. Please try again." },
      { status: 500 }
    )
  }
}
