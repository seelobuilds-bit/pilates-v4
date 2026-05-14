import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { sendSignedCopy } from "@/lib/client-forms"
import { recordClientFormAuditEvent } from "@/lib/client-form-audit"

async function requireOwnerAccess(clientId: string, templateId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "formsEnabled", "Forms & Waivers")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const [client, template, studio] = await Promise.all([
    db.client.findFirst({
      where: { id: clientId, studioId: session.user.studioId },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    }),
    db.clientFormTemplate.findFirst({
      where: { id: templateId, studioId: session.user.studioId },
      select: {
        id: true,
        title: true,
        description: true,
        content: true,
        type: true,
        contactName: true,
        contactEmail: true,
        contactPhone: true,
      },
    }),
    db.studio.findUnique({
      where: { id: session.user.studioId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        logoUrl: true,
        owner: { select: { email: true, firstName: true, lastName: true } },
        appConfig: { select: { supportEmail: true } },
        emailConfig: { select: { replyToEmail: true } },
      },
    }),
  ])

  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  }
  if (!template) {
    return { error: NextResponse.json({ error: "Form template not found" }, { status: 404 }) }
  }
  if (!studio) {
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  }

  return { client, template, studio, actorUserId: session.user.id }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; templateId: string }> }
) {
  try {
    const { clientId, templateId } = await params
    const access = await requireOwnerAccess(clientId, templateId)
    if ("error" in access) return access.error

    const latestRequest = await db.clientFormRequest.findFirst({
      where: {
        clientId,
        templateId,
        status: "COMPLETED",
      },
      orderBy: [{ completedAt: "desc" }, { updatedAt: "desc" }],
    })

    if (!latestRequest) {
      return NextResponse.json({ error: "No completed signed form exists yet for this client" }, { status: 400 })
    }

    const result = await sendSignedCopy({
      studio: access.studio,
      client: access.client,
      template: {
        ...access.template,
        title: latestRequest.snapshotTitle || access.template.title,
        description: latestRequest.snapshotDescription ?? access.template.description,
        content: latestRequest.snapshotContent ?? null,
        type: latestRequest.snapshotType || access.template.type,
        contactName: latestRequest.snapshotContactName ?? access.template.contactName,
        contactEmail: latestRequest.snapshotContactEmail ?? access.template.contactEmail,
        contactPhone: latestRequest.snapshotContactPhone ?? access.template.contactPhone,
      },
      token: latestRequest.token,
      baseUrl: request.url,
    })

    if (!result.sent) {
      return NextResponse.json({ error: result.errors[0] || "Failed to resend signed copy" }, { status: 500 })
    }

    await recordClientFormAuditEvent({
      type: "SIGNED_COPY_SENT",
      studioId: access.studio.id,
      clientId,
      templateId,
      requestId: latestRequest.id,
      actorUserId: access.actorUserId,
      metadata: {
        copyUrl: result.copyUrl,
        pdfUrl: result.pdfUrl,
        automatic: false,
      },
    })

    return NextResponse.json({ ok: true, copyUrl: result.copyUrl })
  } catch (error) {
    console.error("Failed to resend signed copy:", error)
    return NextResponse.json({ error: "Failed to resend signed copy" }, { status: 500 })
  }
}
