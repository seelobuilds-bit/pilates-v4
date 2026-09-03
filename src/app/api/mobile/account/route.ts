import { NextRequest, NextResponse } from "next/server"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import {
  ClientAccountDeletionError,
  deleteClientAccount,
} from "@/lib/client-account-deletion"
import { privateJson } from "@/lib/private-api-response"

export async function DELETE(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(
      request.headers.get("authorization")
    )
    if (!auth.ok || auth.decoded.actorType !== "CLIENT") {
      return privateJson({ error: "Client session required" }, { status: 401 })
    }

    const clientId = auth.decoded.clientId || auth.decoded.sub
    const result = await deleteClientAccount({
      studioId: auth.studio.id,
      clientId,
    })
    return privateJson(result)
  } catch (error) {
    if (error instanceof ClientAccountDeletionError) {
      const status = error.code === "CLIENT_NOT_FOUND" ? 401 : 409
      return privateJson({ error: error.message, code: error.code }, { status })
    }
    console.error("Mobile account deletion failed:", error)
    return NextResponse.json(
      { error: "Account deletion could not be completed. Please try again." },
      { status: 500 }
    )
  }
}
