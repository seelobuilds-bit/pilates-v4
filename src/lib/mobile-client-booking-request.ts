import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { createClientToken } from "@/lib/client-auth"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

/**
 * Turns an authenticated mobile CLIENT request into an internal request for the
 * website booking handlers. Identity is bound to the verified mobile token and
 * the current client record; request-supplied identity fields are ignored.
 */
export async function mobileClientBookingRequest(request: NextRequest, body: Record<string, unknown>) {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) return { error: "Invalid mobile session", status: 401 } as const
  if (auth.decoded.role !== "CLIENT" || auth.decoded.actorType !== "CLIENT") {
    return { error: "Only clients can book classes", status: 403 } as const
  }
  const client = await db.client.findFirst({
    where: { id: auth.decoded.clientId || auth.decoded.sub, studioId: auth.studio.id },
    select: { id: true, email: true, firstName: true, lastName: true, isActive: true },
  })
  if (!client || client.isActive === false) {
    return { error: "Client session no longer exists", status: 401 } as const
  }
  const token = createClientToken({ clientId: client.id, studioId: auth.studio.id, email: client.email })
  if (!token) return { error: "Booking authentication is unavailable", status: 503 } as const
  return {
    studio: auth.studio,
    client,
    request: new NextRequest(request.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...body,
        clientEmail: client.email,
        clientFirstName: client.firstName,
        clientLastName: client.lastName,
      }),
    }),
    params: Promise.resolve({ subdomain: auth.studio.subdomain }),
  }
}
