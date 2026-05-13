import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

const VALID_TEMPLATE_TYPES = new Set(["EMAIL", "SMS"])

function extractVariables(subject: unknown, body: unknown, htmlBody: unknown) {
  const source = [subject, body, htmlBody].filter((value): value is string => typeof value === "string").join("\n")
  return Array.from(new Set(source.match(/\{[A-Za-z][A-Za-z0-9_]*\}/g) || [])).sort()
}

function serializeTemplate(template: {
  id: string
  name: string
  type: "EMAIL" | "SMS"
  subject: string | null
  body: string
  htmlBody: string | null
  variables: string[]
  createdAt: Date
  updatedAt: Date
  _count?: {
    campaigns: number
    automations: number
  }
}) {
  const usedCount = (template._count?.campaigns || 0) + (template._count?.automations || 0)

  return {
    id: template.id,
    name: template.name,
    type: template.type,
    subject: template.subject,
    body: template.body,
    htmlBody: template.htmlBody,
    variables: template.variables,
    usedCount,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  }
}

async function requireOwnerStudio() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
  if (disabledResponse) return { error: disabledResponse }

  return { studioId: session.user.studioId }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ templateId: string }> }
) {
  try {
    const auth = await requireOwnerStudio()
    if ("error" in auth) return auth.error

    const { templateId } = await params
    const template = await db.messageTemplate.findFirst({
      where: { id: templateId, studioId: auth.studioId },
      include: {
        _count: {
          select: {
            campaigns: true,
            automations: true,
          },
        },
      },
    })

    if (!template) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 })
    }

    return NextResponse.json({ template: serializeTemplate(template) })
  } catch (error) {
    console.error("Error fetching message template:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ templateId: string }> }
) {
  try {
    const auth = await requireOwnerStudio()
    if ("error" in auth) return auth.error

    const { templateId } = await params
    const existing = await db.messageTemplate.findFirst({
      where: { id: templateId, studioId: auth.studioId },
    })

    if (!existing) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 })
    }

    const body = await request.json()
    const name = typeof body.name === "string" ? body.name.trim() : existing.name
    const type = typeof body.type === "string" ? body.type.toUpperCase() : existing.type
    const subject = typeof body.subject === "string" && body.subject.trim() ? body.subject.trim() : null
    const messageBody = typeof body.body === "string" ? body.body.trim() : existing.body
    const htmlBody = typeof body.htmlBody === "string" && body.htmlBody.trim() ? body.htmlBody : null

    if (!name || !VALID_TEMPLATE_TYPES.has(type) || !messageBody) {
      return NextResponse.json({ error: "Template name, type, and body are required" }, { status: 400 })
    }

    if (type === "EMAIL" && !subject) {
      return NextResponse.json({ error: "Email templates require a subject" }, { status: 400 })
    }

    const template = await db.messageTemplate.update({
      where: { id: existing.id },
      data: {
        name,
        type: type as "EMAIL" | "SMS",
        subject: type === "EMAIL" ? subject : null,
        body: messageBody,
        htmlBody: type === "EMAIL" ? htmlBody : null,
        variables: extractVariables(subject, messageBody, htmlBody),
      },
      include: {
        _count: {
          select: {
            campaigns: true,
            automations: true,
          },
        },
      },
    })

    return NextResponse.json({ template: serializeTemplate(template) })
  } catch (error) {
    console.error("Error updating message template:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ templateId: string }> }
) {
  try {
    const auth = await requireOwnerStudio()
    if ("error" in auth) return auth.error

    const { templateId } = await params
    const existing = await db.messageTemplate.findFirst({
      where: { id: templateId, studioId: auth.studioId },
      select: { id: true },
    })

    if (!existing) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 })
    }

    await db.$transaction([
      db.campaign.updateMany({
        where: { studioId: auth.studioId, templateId: existing.id },
        data: { templateId: null },
      }),
      db.automation.updateMany({
        where: { studioId: auth.studioId, templateId: existing.id },
        data: { templateId: null },
      }),
      db.messageTemplate.delete({
        where: { id: existing.id },
      }),
    ])

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting message template:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
