import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { createClientFormRequest } from "@/lib/client-forms"

type RequestStatus = "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"
type DeliveryChannel = "EMAIL" | "SMS" | "MANUAL"

async function requireOwnerAndTemplate(clientId: string, templateId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "formsEnabled", "Forms & Waivers")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const client = await db.client.findFirst({
    where: {
      id: clientId,
      studioId: session.user.studioId,
    },
    select: { id: true, email: true, phone: true, firstName: true, lastName: true },
  })
  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  }

  const template = await db.clientFormTemplate.findFirst({
    where: {
      id: templateId,
      studioId: session.user.studioId,
      deletedAt: null,
    },
    select: {
      id: true,
      title: true,
      description: true,
      content: true,
      type: true,
      status: true,
      schemaJson: true,
      isRequired: true,
      profileVisible: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
    },
  })
  if (!template) {
    return { error: NextResponse.json({ error: "Form template not found" }, { status: 404 }) }
  }
  if (template.status !== "PUBLISHED") {
    return { error: NextResponse.json({ error: "Only published templates can be sent to clients" }, { status: 400 }) }
  }

  const studio = await db.studio.findUnique({
    where: { id: session.user.studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      primaryColor: true,
      logoUrl: true,
      owner: {
        select: {
          email: true,
          firstName: true,
          lastName: true,
        },
      },
      appConfig: {
        select: {
          supportEmail: true,
        },
      },
      emailConfig: {
        select: {
          replyToEmail: true,
        },
      },
    },
  })
  if (!studio) {
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  }

  return { session, client, template, studio }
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
    const { created, publicUrl } = await createClientFormRequest({
      studio: access.studio,
      client: access.client,
      template: access.template,
      initiatedByUserId: access.session.user.id ?? undefined,
      deliveryChannel: channel,
      subject,
      message,
      expiresInDays: Number.isFinite(expiresInDays) && expiresInDays > 0 ? expiresInDays : null,
      baseUrl: request.url,
    })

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
    const errorMessage = error instanceof Error ? error.message : "Failed to send form request"
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
