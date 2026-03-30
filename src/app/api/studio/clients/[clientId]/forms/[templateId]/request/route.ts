import { randomUUID } from "crypto"
import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

type RequestStatus = "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"
type DeliveryChannel = "EMAIL" | "SMS" | "MANUAL"

async function requireOwnerAndTemplate(clientId: string, templateId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const client = await db.client.findFirst({
    where: {
      id: clientId,
      studioId: session.user.studioId,
    },
    select: { id: true, email: true, firstName: true, lastName: true },
  })
  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  }

  const template = await db.clientFormTemplate.findFirst({
    where: {
      id: templateId,
      studioId: session.user.studioId,
    },
    select: { id: true, title: true, type: true, isRequired: true, profileVisible: true },
  })
  if (!template) {
    return { error: NextResponse.json({ error: "Form template not found" }, { status: 404 }) }
  }

  return { session, client, template }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; templateId: string }> }
) {
  try {
    const { clientId, templateId } = await params
    const access = await requireOwnerAndTemplate(clientId, templateId)
    if ("error" in access) return access.error

    const body = await request.json().catch(() => ({}))
    const deliveryChannel = String(body.deliveryChannel || "MANUAL").toUpperCase() as DeliveryChannel
    const channel: DeliveryChannel = deliveryChannel === "EMAIL" || deliveryChannel === "SMS" ? deliveryChannel : "MANUAL"
    const subject = typeof body.subject === "string" ? body.subject.trim() || null : null
    const message = typeof body.message === "string" ? body.message.trim() || null : null
    const expiresInDays = Number(body.expiresInDays || 0)
    const expiresAt = Number.isFinite(expiresInDays) && expiresInDays > 0
      ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
      : null

    const requestToken = randomUUID()
    const created = await db.clientFormRequest.create({
      data: {
        studioId: access.session.user.studioId!,
        clientId,
        templateId,
        initiatedByUserId: access.session.user.id ?? undefined,
        status: "SENT",
        deliveryChannel: channel,
        token: requestToken,
        subject:
          subject ||
          `Complete ${access.template.title}${access.template.type === "WAIVER" ? " waiver" : ""}`,
        message:
          message ||
          `Please complete ${access.template.title} for ${access.client.firstName} ${access.client.lastName}.`,
        sentAt: new Date(),
        expiresAt,
      },
    })

    const publicUrl = new URL(`/forms/${created.token}`, request.url).toString()

    return NextResponse.json({
      request: {
        id: created.id,
        status: created.status,
        deliveryChannel: created.deliveryChannel,
        token: created.token,
        subject: created.subject,
        message: created.message,
        sentAt: created.sentAt?.toISOString() || null,
        openedAt: created.openedAt?.toISOString() || null,
        completedAt: created.completedAt?.toISOString() || null,
        cancelledAt: created.cancelledAt?.toISOString() || null,
        expiresAt: created.expiresAt?.toISOString() || null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        publicUrl,
      },
    })
  } catch (error) {
    console.error("Failed to create form request:", error)
    return NextResponse.json({ error: "Failed to send form request" }, { status: 500 })
  }
}
