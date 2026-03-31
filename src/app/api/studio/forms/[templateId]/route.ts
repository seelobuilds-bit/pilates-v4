import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"

const FORM_TYPES = new Set<FormType>(["WAIVER", "HEALTH_AND_SAFETY", "ONBOARDING", "COMPLIANCE", "CUSTOM"])
const FORM_STATUSES = new Set<FormStatus>(["DRAFT", "PUBLISHED", "ARCHIVED"])

function serializeTemplate(template: {
  id: string
  title: string
  description: string | null
  content: string | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  type: FormType
  status: FormStatus
  isRequired: boolean
  profileVisible: boolean
  createdAt: Date
  updatedAt: Date
  schemaJson: unknown
}) {
  return {
    id: template.id,
    title: template.title,
    description: template.description,
    content: template.content,
    contactName: template.contactName,
    contactEmail: template.contactEmail,
    contactPhone: template.contactPhone,
    type: template.type,
    status: template.status,
    isRequired: template.isRequired,
    profileVisible: template.profileVisible,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
    schema: normalizeFormSchema(template.schemaJson),
    submission: null,
  }
}

async function requireOwnerAndTemplate(templateId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const template = await db.clientFormTemplate.findFirst({
    where: {
      id: templateId,
      studioId: session.user.studioId,
    },
  })

  if (!template) {
    return { error: NextResponse.json({ error: "Form template not found" }, { status: 404 }) }
  }

  return { template }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ templateId: string }> }
) {
  try {
    const { templateId } = await params
    const access = await requireOwnerAndTemplate(templateId)
    if ("error" in access) return access.error

    const body = await request.json()
    const title = typeof body.title === "string" ? body.title.trim() : access.template.title
    const type = FORM_TYPES.has(body.type) ? body.type : access.template.type
    const status = FORM_STATUSES.has(body.status) ? body.status : access.template.status

    if (!title) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 })
    }

    const template = await db.clientFormTemplate.update({
      where: { id: templateId },
      data: {
        title,
        description:
          typeof body.description === "string" ? body.description.trim() || null : access.template.description,
        content:
          typeof body.content === "string" ? body.content.trim() || null : access.template.content,
        contactName:
          typeof body.contactName === "string" ? body.contactName.trim() || null : access.template.contactName,
        contactEmail:
          typeof body.contactEmail === "string" ? body.contactEmail.trim() || null : access.template.contactEmail,
        contactPhone:
          typeof body.contactPhone === "string" ? body.contactPhone.trim() || null : access.template.contactPhone,
        type,
        status,
        isRequired: typeof body.isRequired === "boolean" ? body.isRequired : access.template.isRequired,
        profileVisible:
          typeof body.profileVisible === "boolean" ? body.profileVisible : access.template.profileVisible,
        schemaJson: normalizeFormSchema(body.schema ?? access.template.schemaJson) as unknown as Prisma.InputJsonValue,
      },
    })

    return NextResponse.json(serializeTemplate(template))
  } catch (error) {
    console.error("Failed to update studio form:", error)
    return NextResponse.json({ error: "Failed to update form" }, { status: 500 })
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ templateId: string }> }
) {
  try {
    const { templateId } = await params
    const access = await requireOwnerAndTemplate(templateId)
    if ("error" in access) return access.error

    const [requestCount, submissionCount] = await Promise.all([
      db.clientFormRequest.count({
        where: { templateId },
      }),
      db.clientFormSubmission.count({
        where: { templateId },
      }),
    ])

    if (requestCount > 0 || submissionCount > 0) {
      return NextResponse.json(
        { error: "This template has already been sent or signed. Archive it instead of deleting it." },
        { status: 400 }
      )
    }

    await db.clientFormTemplate.delete({ where: { id: templateId } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Failed to delete studio form:", error)
    return NextResponse.json({ error: "Failed to delete form" }, { status: 500 })
  }
}
